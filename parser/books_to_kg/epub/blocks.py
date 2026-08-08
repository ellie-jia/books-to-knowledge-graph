"""XHTML → 段落文本。

只用标准库 html.parser：确定性是硬要求，BeautifulSoup 会依环境挑不同后端。
"""

from __future__ import annotations

import re
import unicodedata
from html.parser import HTMLParser

from books_to_kg.config import ParserConfig
from books_to_kg.vendor.sanitize import sanitize_extracted_text

#: 会独立成段的块级标签。
BLOCK_TAGS = frozenset(
    {"p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "dd", "dt", "pre", "td"}
)

#: 内容完全丢弃的标签。
DROP_TAGS = frozenset({"script", "style", "head", "title"})

_WHITESPACE = re.compile(r"\s+")
SENTENCE_ENDERS = frozenset("。！？.!?…")


def normalize_text(raw: str, config: ParserConfig) -> str:
    """NFC + 折叠空白 + 去首尾。刻意不用 NFKC——那会改写原文外观。"""
    normalized = unicodedata.normalize(config.unicode_normalization, raw)
    return _WHITESPACE.sub(" ", normalized).strip()


class _BlockCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[str] = []
        self._stack: list[str] = []
        self._buffer: list[str] = []
        self._drop_depth = 0

    def _flush(self) -> None:
        text = "".join(self._buffer)
        self._buffer = []
        if text.strip():
            self.blocks.append(text)

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in DROP_TAGS:
            self._drop_depth += 1
            return
        if self._drop_depth:
            return
        if tag in BLOCK_TAGS:
            # 进入嵌套块级元素前先结算已积累的裸文本，避免 div>p 被算两次
            self._flush()
            self._stack.append(tag)
        elif tag == "br":
            self._buffer.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in DROP_TAGS:
            self._drop_depth = max(0, self._drop_depth - 1)
            return
        if self._drop_depth:
            return
        if tag in BLOCK_TAGS:
            self._flush()
            if self._stack and self._stack[-1] == tag:
                self._stack.pop()

    def handle_data(self, data: str) -> None:
        if self._drop_depth:
            return
        self._buffer.append(data)

    def close(self) -> None:  # type: ignore[override]
        super().close()
        self._flush()


def split_normalized_block(text: str, config: ParserConfig) -> tuple[str, ...]:
    """Split one normalized block without changing its scalar sequence."""
    if not text:
        return ()
    result: list[str] = []
    remaining = text
    while remaining:
        if (
            len(remaining) <= config.max_paragraph_unicode_scalars
            and len(remaining.encode("utf-8")) <= config.max_paragraph_utf8_bytes
        ):
            result.append(remaining)
            break

        prefix = remaining[: config.max_paragraph_unicode_scalars]
        while prefix and len(prefix.encode("utf-8")) > config.max_paragraph_utf8_bytes:
            prefix = prefix[:-1]
        if not prefix:
            raise ValueError("unable to split a normalized block within paragraph limits")

        cut = len(prefix)
        for index in range(len(prefix) - 1, len(prefix) // 2 - 1, -1):
            if prefix[index] in SENTENCE_ENDERS:
                cut = index + 1
                break
        result.append(prefix[:cut])
        remaining = remaining[cut:]
    return tuple(result)


def extract_blocks(html: str, config: ParserConfig) -> tuple[tuple[str, ...], int]:
    """返回 (段落, 被清理的不可见字符数)。

    清理复用 vendored `sanitize_extracted_text`——零宽空格、双向控制符等不可见字符
    会污染 textHash，让内容相同的段落产生不同锚点。清理数量要写进 parse-report。
    """
    collector = _BlockCollector()
    collector.feed(html)
    collector.close()

    result: list[str] = []
    removed_total = 0
    for raw in collector.blocks:
        cleaned, removed = sanitize_extracted_text(raw)
        removed_total += removed
        text = normalize_text(cleaned, config)
        if len(text) >= config.min_paragraph_characters:
            result.extend(split_normalized_block(text, config))
    return tuple(result), removed_total

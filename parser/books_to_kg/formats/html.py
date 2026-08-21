"""HTML format adapter。

固定 stdlib `html.parser` backend；只接受文档显式声明的编码（`<meta charset>` /
`<?xml encoding?>`）或 UTF-8，解码失败即失败。`domPath` 只用于审计显示，不进入
anchor identity。改造自 book-to-skill 的正文提取思路，但使用固定 stdlib backend，
不复制其 trafilatura → BeautifulSoup → stdlib 的环境驱动三级链。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path

from books_to_kg.config import ParserConfig
from books_to_kg.epub.blocks import normalize_text, split_normalized_block
from books_to_kg.metadata_fallback import resolve_author, resolve_language, resolve_title
from books_to_kg.source_blocks import (
    ExtractedDocument,
    ExtractedSection,
    ExtractionDiagnostics,
    SourceBlock,
    SourcePosition,
)
from books_to_kg.structure.sections import infer_chapter_level
from books_to_kg.vendor.sanitize import sanitize_extracted_text

SOURCE_FORMAT = "html"
PARSER_PROFILE = "html-v1"
HTML_EXTENSIONS = frozenset({".html", ".htm", ".xhtml"})
SINGLE_DOCUMENT_REF = "document"

#: 内容完全丢弃的标签（脚本、样式与不可见备用内容）。
_DROP_TAGS = frozenset({"script", "style", "head", "noscript"})
#: 独立成段的块级标签。
_BLOCK_TAGS = frozenset(
    {"p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "dd", "dt", "pre", "td", "th"}
)
_HEADING_LEVELS = {f"h{n}": n for n in range(1, 7)}

_META_CHARSET = re.compile(rb'<meta[^>]+charset=["\']?\s*([a-zA-Z0-9_\-]+)', re.IGNORECASE)
_XML_ENCODING = re.compile(rb'<\?xml[^>]+encoding=["\']([a-zA-Z0-9_\-]+)', re.IGNORECASE)


class HtmlFormatError(RuntimeError):
    """HTML 源文件无法按合同解析（编码声明无效、解码失败等）。"""


@dataclass(frozen=True)
class HtmlBlock:
    block_index: int
    dom_path: str
    heading_level: int | None  # None 表示正文块，非 None 表示这是一个 <hN> 标题
    text: str


@dataclass(frozen=True)
class HtmlDocument:
    title: str | None
    author: str | None
    language: str | None
    blocks: tuple[HtmlBlock, ...]


def _detect_encoding(raw_bytes: bytes) -> str:
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig"
    head = raw_bytes[:4096]
    match = _META_CHARSET.search(head) or _XML_ENCODING.search(head)
    if match:
        try:
            return match.group(1).decode("ascii").lower()
        except UnicodeDecodeError:
            return "utf-8"
    return "utf-8"


def _decode(raw_bytes: bytes) -> str:
    encoding = _detect_encoding(raw_bytes)
    try:
        return raw_bytes.decode(encoding, errors="strict")
    except (UnicodeDecodeError, LookupError) as error:
        raise HtmlFormatError(f"HTML 源文件声明或默认的编码 {encoding!r} 无法解码：{error}") from error


class _HtmlCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title: str | None = None
        self.author: str | None = None
        self.language: str | None = None
        self.blocks: list[HtmlBlock] = []

        self._stack: list[str] = []
        self._buffer: list[str] = []
        self._buffer_heading_level: int | None = None
        self._drop_depth = 0
        self._in_title = False
        self._block_index = 0

    def _dom_path(self) -> str:
        return "/".join(self._stack) if self._stack else "/"

    def _flush(self) -> None:
        text = "".join(self._buffer)
        self._buffer = []
        heading_level = self._buffer_heading_level
        self._buffer_heading_level = None
        if text.strip():
            self.blocks.append(
                HtmlBlock(block_index=self._block_index, dom_path=self._dom_path(), heading_level=heading_level, text=text)
            )
            self._block_index += 1

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "meta":
            name = (attr_map.get("name") or "").lower()
            if name == "author" and attr_map.get("content"):
                self.author = attr_map["content"]
            return
        if tag == "html" and attr_map.get("lang"):
            self.language = attr_map["lang"]
        if tag == "title":
            # <title> lives inside <head>, which is itself a drop-tag — capture it
            # unconditionally, independent of the current drop depth.
            self._in_title = True
            return
        if tag in _DROP_TAGS:
            self._drop_depth += 1
            return
        if self._drop_depth:
            return
        if tag in _BLOCK_TAGS:
            self._flush()
            self._stack.append(tag)
            self._buffer_heading_level = _HEADING_LEVELS.get(tag)
        elif tag == "br":
            self._buffer.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
            return
        if tag in _DROP_TAGS:
            self._drop_depth = max(0, self._drop_depth - 1)
            return
        if self._drop_depth:
            return
        if tag in _BLOCK_TAGS:
            self._flush()
            if self._stack and self._stack[-1] == tag:
                self._stack.pop()

    def handle_data(self, data: str) -> None:
        if self._in_title and self.title is None:
            stripped = data.strip()
            if stripped:
                self.title = stripped
        if self._drop_depth:
            return
        self._buffer.append(data)

    def close(self) -> None:  # type: ignore[override]
        super().close()
        self._flush()


def parse_html_document(text: str) -> HtmlDocument:
    collector = _HtmlCollector()
    collector.feed(text)
    collector.close()
    return HtmlDocument(
        title=collector.title, author=collector.author, language=collector.language, blocks=tuple(collector.blocks)
    )


@dataclass(frozen=True)
class HtmlExtraction:
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    invisible_characters_removed: int
    structure_source: str


def _sections_from_blocks(blocks: tuple[HtmlBlock, ...], config: ParserConfig) -> tuple[tuple[ExtractedSection, ...], int, str]:
    invisible_removed = 0

    def make_source_block(block: HtmlBlock, text: str) -> SourceBlock:
        return SourceBlock(
            document_ref=SINGLE_DOCUMENT_REF,
            text=text,
            position=SourcePosition(kind="html", payload={"blockIndex": block.block_index, "domPath": block.dom_path}),
        )

    def clean(raw: str) -> str | None:
        nonlocal invisible_removed
        cleaned, removed = sanitize_extracted_text(raw)
        invisible_removed += removed
        normalized = normalize_text(cleaned, config)
        if len(normalized) < config.min_paragraph_characters:
            return None
        return normalized

    headings = [b for b in blocks if b.heading_level is not None]
    if not headings:
        section_blocks: list[SourceBlock] = []
        for block in blocks:
            normalized = clean(block.text)
            if normalized is None:
                continue
            for chunk in split_normalized_block(normalized, config):
                section_blocks.append(make_source_block(block, chunk))
        return (
            (ExtractedSection(section_key="ch01", title="", order=1, blocks=tuple(section_blocks)),),
            invisible_removed,
            "single_document",
        )

    chapter_level = infer_chapter_level(
        [_HeadingLevelOnly(level=b.heading_level) for b in headings]  # type: ignore[misc]
    )
    chapter_headings = [b for b in headings if b.heading_level == chapter_level]

    sections: list[ExtractedSection] = []
    for order, heading in enumerate(chapter_headings, start=1):
        content_end = len(blocks)
        for other in headings:
            if other.block_index > heading.block_index and (other.heading_level or 99) <= chapter_level:
                content_end = other.block_index
                break
        section_blocks = []
        for block in blocks:
            if block.block_index <= heading.block_index or block.block_index >= content_end:
                continue
            if block.heading_level is not None:
                continue  # 小节标题：并入所在章节，不单独成段
            normalized = clean(block.text)
            if normalized is None:
                continue
            for chunk in split_normalized_block(normalized, config):
                section_blocks.append(make_source_block(block, chunk))
        sections.append(
            ExtractedSection(section_key=f"ch{order:02d}", title=heading.text.strip(), order=order, blocks=tuple(section_blocks))
        )
    return tuple(sections), invisible_removed, "headings"


@dataclass(frozen=True)
class _HeadingLevelOnly:
    """`infer_chapter_level` 只读 `.level`；避免为了复用它而牵出整个 markdown HeadingCandidate 形状。"""

    level: int
    line_index: int = 0
    title: str = ""
    kind: str = "html"


def extract_html(path: Path, config: ParserConfig) -> HtmlExtraction:
    text = _decode(path.read_bytes())
    document = parse_html_document(text)
    sections, invisible_removed, structure_source = _sections_from_blocks(document.blocks, config)

    first_heading = next((b.text.strip() for b in document.blocks if b.heading_level is not None), None)
    title = resolve_title(explicit=document.title, first_heading=first_heading, filename_stem=path.stem)

    if structure_source == "single_document":
        sections = (ExtractedSection(section_key="ch01", title=title, order=1, blocks=sections[0].blocks),)

    author = resolve_author(document.author)
    language = resolve_language(document.language)

    return HtmlExtraction(
        title=title,
        author=author,
        language=language,
        sections=sections,
        invisible_characters_removed=invisible_removed,
        structure_source=structure_source,
    )


def to_extracted_document(extraction: HtmlExtraction) -> ExtractedDocument:
    return ExtractedDocument(
        source_format=SOURCE_FORMAT,
        parser_profile=PARSER_PROFILE,
        title=extraction.title,
        author=extraction.author,
        language=extraction.language,
        sections=extraction.sections,
        diagnostics=ExtractionDiagnostics(
            invisible_characters_removed=extraction.invisible_characters_removed,
            extra={"structure_source": extraction.structure_source},
        ),
    )


class HtmlAdapter:
    source_format = SOURCE_FORMAT
    parser_profile = PARSER_PROFILE

    def extract(self, path: Path, config: ParserConfig) -> ExtractedDocument:
        return to_extracted_document(extract_html(path, config))

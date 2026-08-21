"""标题边界 → 章节与段落。

章节层级用"文档中出现次数最多的标题层级"推断（并列时取更深层级）：真实书籍里
正文章节远多于一个封面/书名标题，众数天然区分"这是章节"与"这只是标题容器"。
比章节层级更浅的标题（例如单独出现一次的书名 H1）视为容器，其下内容并入下一章；
比章节层级更深的标题视为小节，并入所在章节，不单独成章——与 EPUB 的
CONTAINER/SECTION 分类是同一个思路，只是用众数代替了 nav 深度。
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

from books_to_kg.structure.headings import HeadingCandidate, compute_fence_flags


@dataclass(frozen=True)
class TextParagraph:
    line_start: int  # 1-based, inclusive
    line_end: int  # 1-based, inclusive
    text: str


def infer_chapter_level(headings: list[HeadingCandidate]) -> int:
    if not headings:
        return 1
    counts = Counter(h.level for h in headings)
    max_count = max(counts.values())
    candidates = [level for level, count in counts.items() if count == max_count]
    return max(candidates)


def _heading_line_span(heading: HeadingCandidate) -> tuple[int, int]:
    """标题占用的 0-based 行区间 [start, end)：Setext/RST 额外占用一行下划线。"""
    if heading.kind in ("setext", "rst"):
        return (heading.line_index, heading.line_index + 2)
    return (heading.line_index, heading.line_index + 1)


def _paragraph_blocks(
    lines: tuple[str, ...],
    in_fence: tuple[bool, ...],
    skip_lines: frozenset[int],
    start: int,
    end: int,
) -> list[TextParagraph]:
    """[start, end) 0-based 区间内按空行切分段落；fenced code block 内部不切分；跳过标题行。"""
    paragraphs: list[TextParagraph] = []
    buffer: list[str] = []
    buffer_start: int | None = None

    def flush(up_to_index: int) -> None:
        nonlocal buffer, buffer_start
        if buffer_start is not None and buffer:
            text = "\n".join(buffer).strip("\n")
            if text.strip():
                paragraphs.append(TextParagraph(line_start=buffer_start + 1, line_end=up_to_index, text=text))
        buffer = []
        buffer_start = None

    for index in range(start, end):
        if index in skip_lines:
            flush(index)
            continue
        line = lines[index]
        is_blank = not line.strip()
        if is_blank and not in_fence[index]:
            flush(index)
            continue
        if buffer_start is None:
            buffer_start = index
        buffer.append(line)
    flush(end)
    return paragraphs


def build_paragraphs_for_document(lines: tuple[str, ...]) -> list[TextParagraph]:
    """无标题文档整体当一个 section 用：按空行切分全部段落。"""
    in_fence = compute_fence_flags(lines)
    return _paragraph_blocks(lines, in_fence, frozenset(), 0, len(lines))


@dataclass(frozen=True)
class TextSection:
    section_key: str
    title: str
    order: int
    paragraphs: tuple[TextParagraph, ...]


def build_sections(lines: tuple[str, ...], headings: list[HeadingCandidate]) -> tuple[TextSection, ...]:
    """返回按章节层级分组的段落；调用方（format adapter）负责把 TextParagraph 转成 SourceBlock，
    以及在没有标题时应用 metadata-fallback-v1 决定单一 section 的标题。"""
    if not headings:
        paragraphs = build_paragraphs_for_document(lines)
        return (TextSection(section_key="ch01", title="", order=1, paragraphs=tuple(paragraphs)),)

    in_fence = compute_fence_flags(lines)
    chapter_level = infer_chapter_level(headings)
    ordered = sorted(headings, key=lambda h: h.line_index)
    chapter_headings = [h for h in ordered if h.level == chapter_level]

    all_skip_lines: set[int] = set()
    for h in ordered:
        start, end = _heading_line_span(h)
        all_skip_lines.update(range(start, end))

    sections: list[TextSection] = []
    for order, heading in enumerate(chapter_headings, start=1):
        _, content_start = _heading_line_span(heading)
        content_end = len(lines)
        for other in ordered:
            if other.line_index > heading.line_index and other.level <= chapter_level:
                content_end = other.line_index
                break
        paragraphs = _paragraph_blocks(lines, in_fence, frozenset(all_skip_lines), content_start, content_end)
        sections.append(
            TextSection(section_key=f"ch{order:02d}", title=heading.title, order=order, paragraphs=tuple(paragraphs))
        )
    return tuple(sections)

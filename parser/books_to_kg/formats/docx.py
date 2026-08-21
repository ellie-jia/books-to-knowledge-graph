"""DOCX format adapter：手工解析 OOXML WordprocessingML，不依赖 python-docx。

固定 stdlib `zipfile` + `xml.etree.ElementTree` backend；复用 EPUB 已有的归档与 XML
安全闸门（`epub/safety.py` 的 `assert_archive_safe`/`safe_fromstring` 本就与格式无关，
只按 ZIP 结构与 XML 字节工作）——DTD/ENTITY 拒绝、归档条目数、单文件与总解压字节数、
压缩比、路径穿越上限，DOCX 与 EPUB 完全共用同一套限制，不重新实现一遍。
"""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree

from books_to_kg.config import ParserConfig
from books_to_kg.epub.blocks import normalize_text, split_normalized_block
from books_to_kg.epub.safety import assert_archive_safe, safe_fromstring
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

SOURCE_FORMAT = "docx"
PARSER_PROFILE = "docx-v1"
DOCX_EXTENSIONS = frozenset({".docx"})
DOCUMENT_PART = "word/document.xml"
EXTRACTION_BACKEND = "stdlib-zipfile-elementtree-docx-v1"

W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
CP_NS = "{http://schemas.openxmlformats.org/package/2006/metadata/core-properties}"
DC_NS = "{http://purl.org/dc/elements/1.1/}"

_HEADING_STYLE_ID_PATTERN = re.compile(r"^heading(\d)$", re.IGNORECASE)
_HEADING_NAME_PATTERN = re.compile(r"^heading\s*(\d)$", re.IGNORECASE)


class DocxFormatError(RuntimeError):
    """DOCX 源文件无法按合同解析。"""


@dataclass(frozen=True)
class DocxBlock:
    block_index: int
    heading_level: int | None
    table_cell: str | None
    text: str


@dataclass(frozen=True)
class DocxDocument:
    title: str | None
    author: str | None
    language: str | None
    blocks: tuple[DocxBlock, ...]


def _read_part(zf: zipfile.ZipFile, name: str) -> ElementTree.Element | None:
    try:
        data = zf.read(name)
    except KeyError:
        return None
    return safe_fromstring(data)


def _heading_levels_from_styles(styles_root: ElementTree.Element | None) -> dict[str, int]:
    """styleId → 标题层级。同时认 Word 默认 styleId（`Heading1`）与 `<w:name w:val="heading 1"/>`。"""
    levels: dict[str, int] = {}
    if styles_root is None:
        return levels
    for style in styles_root.iter(f"{W_NS}style"):
        style_id = style.get(f"{W_NS}styleId")
        if not style_id:
            continue
        match = _HEADING_STYLE_ID_PATTERN.match(style_id)
        if match:
            levels[style_id] = int(match.group(1))
            continue
        name_el = style.find(f"{W_NS}name")
        name_val = name_el.get(f"{W_NS}val") if name_el is not None else None
        if name_val:
            name_match = _HEADING_NAME_PATTERN.match(name_val)
            if name_match:
                levels[style_id] = int(name_match.group(1))
    return levels


def _paragraph_style_id(paragraph: ElementTree.Element) -> str | None:
    p_pr = paragraph.find(f"{W_NS}pPr")
    if p_pr is None:
        return None
    p_style = p_pr.find(f"{W_NS}pStyle")
    if p_style is None:
        return None
    return p_style.get(f"{W_NS}val")


def _paragraph_text(paragraph: ElementTree.Element) -> str:
    """按文档顺序拼接 `<w:t>` 文本；`<w:tab/>` 记一个制表符，`<w:br/>`/`<w:cr/>` 记一个空格。"""
    parts: list[str] = []
    for node in paragraph.iter():
        tag = node.tag
        if tag == f"{W_NS}t":
            parts.append(node.text or "")
        elif tag == f"{W_NS}tab":
            parts.append("\t")
        elif tag in (f"{W_NS}br", f"{W_NS}cr"):
            parts.append(" ")
    return "".join(parts)


def _walk_body(
    container: ElementTree.Element,
    heading_levels: dict[str, int],
    counter: list[int],
    table_cell: str | None = None,
) -> list[DocxBlock]:
    """按文档顺序遍历 body 的直接子元素；`<w:sdt>`（content control）透明展开；
    表格逐行逐格递归，单元格内段落携带 `tableCell` 位置标签；`w:vMerge continue`
    的空续格没有 `<w:t>`，天然被"少于最短段落字符数"过滤掉，不需要特判。
    """
    blocks: list[DocxBlock] = []
    for child in container:
        tag = child.tag
        if tag == f"{W_NS}p":
            text = _paragraph_text(child)
            if text.strip():
                style_id = _paragraph_style_id(child)
                blocks.append(
                    DocxBlock(
                        block_index=counter[0],
                        heading_level=heading_levels.get(style_id or ""),
                        table_cell=table_cell,
                        text=text,
                    )
                )
                counter[0] += 1
        elif tag == f"{W_NS}tbl":
            for row_index, row in enumerate(child.iter(f"{W_NS}tr"), start=1):
                for col_index, cell in enumerate(row.findall(f"{W_NS}tc"), start=1):
                    cell_label = f"r{row_index}c{col_index}"
                    blocks.extend(_walk_body(cell, heading_levels, counter, table_cell=cell_label))
        elif tag == f"{W_NS}sdt":
            content = child.find(f"{W_NS}sdtContent")
            if content is not None:
                blocks.extend(_walk_body(content, heading_levels, counter, table_cell=table_cell))
        # 其余元素（sectPr、bookmarkStart 等）不携带正文，跳过。
    return blocks


def parse_docx_document(zf: zipfile.ZipFile) -> DocxDocument:
    document_root = _read_part(zf, DOCUMENT_PART)
    if document_root is None:
        raise DocxFormatError(f"DOCX 缺少 {DOCUMENT_PART}")
    body = document_root.find(f"{W_NS}body")
    if body is None:
        raise DocxFormatError(f"{DOCUMENT_PART} 缺少 <w:body>")

    styles_root = _read_part(zf, "word/styles.xml")
    heading_levels = _heading_levels_from_styles(styles_root)

    counter = [0]
    blocks = tuple(_walk_body(body, heading_levels, counter))

    title: str | None = None
    author: str | None = None
    language: str | None = None
    core_root = _read_part(zf, "docProps/core.xml")
    if core_root is not None:
        title_el = core_root.find(f"{DC_NS}title")
        creator_el = core_root.find(f"{DC_NS}creator")
        language_el = core_root.find(f"{DC_NS}language")
        title = title_el.text.strip() if title_el is not None and title_el.text and title_el.text.strip() else None
        author = (
            creator_el.text.strip() if creator_el is not None and creator_el.text and creator_el.text.strip() else None
        )
        language = (
            language_el.text.strip()
            if language_el is not None and language_el.text and language_el.text.strip()
            else None
        )

    return DocxDocument(title=title, author=author, language=language, blocks=blocks)


@dataclass(frozen=True)
class DocxExtraction:
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    invisible_characters_removed: int
    structure_source: str


def _sections_from_blocks(
    blocks: tuple[DocxBlock, ...], config: ParserConfig
) -> tuple[tuple[ExtractedSection, ...], int, str]:
    invisible_removed = 0

    def make_source_block(block: DocxBlock, text: str) -> SourceBlock:
        payload: dict[str, str | int | None] = {"blockIndex": block.block_index, "tableCell": block.table_cell}
        return SourceBlock(
            document_ref=DOCUMENT_PART,
            text=text,
            position=SourcePosition(kind="docx", payload={"part": DOCUMENT_PART, **payload}),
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

    chapter_level = infer_chapter_level([_LevelOnly(level=b.heading_level) for b in headings])  # type: ignore[misc]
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
                continue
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
class _LevelOnly:
    level: int
    line_index: int = 0
    title: str = ""
    kind: str = "docx"


def extract_docx(path: Path, config: ParserConfig) -> DocxExtraction:
    assert_archive_safe(path, config)
    with zipfile.ZipFile(path) as zf:
        document = parse_docx_document(zf)

    sections, invisible_removed, structure_source = _sections_from_blocks(document.blocks, config)

    first_heading = next((b.text.strip() for b in document.blocks if b.heading_level is not None), None)
    title = resolve_title(explicit=document.title, first_heading=first_heading, filename_stem=path.stem)
    if structure_source == "single_document":
        sections = (ExtractedSection(section_key="ch01", title=title, order=1, blocks=sections[0].blocks),)

    return DocxExtraction(
        title=title,
        author=resolve_author(document.author),
        language=resolve_language(document.language),
        sections=sections,
        invisible_characters_removed=invisible_removed,
        structure_source=structure_source,
    )


def to_extracted_document(extraction: DocxExtraction) -> ExtractedDocument:
    return ExtractedDocument(
        source_format=SOURCE_FORMAT,
        parser_profile=PARSER_PROFILE,
        title=extraction.title,
        author=extraction.author,
        language=extraction.language,
        sections=extraction.sections,
        diagnostics=ExtractionDiagnostics(
            invisible_characters_removed=extraction.invisible_characters_removed,
            extra={"structure_source": extraction.structure_source, "extractionBackend": EXTRACTION_BACKEND},
        ),
    )


class DocxAdapter:
    source_format = SOURCE_FORMAT
    parser_profile = PARSER_PROFILE

    def extract(self, path: Path, config: ParserConfig) -> ExtractedDocument:
        return to_extracted_document(extract_docx(path, config))

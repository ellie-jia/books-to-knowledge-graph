"""text/Markdown/RST/AsciiDoc format adapter。

固定 stdlib backend：只接受 UTF-8（可选 BOM），解码失败即失败，不猜测其他编码、
不用 `errors="replace"` 兜底。章节边界改造自 book-to-skill 的多语言标题识别思路，
但输出真实边界记录而非"检测到 N 章"这类计数（见 `structure/headings.py`）。
"""

from __future__ import annotations

from dataclasses import dataclass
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
from books_to_kg.structure.headings import detect_headings
from books_to_kg.structure.sections import TextSection, build_sections
from books_to_kg.vendor.sanitize import sanitize_extracted_text

SOURCE_FORMAT = "text"
PARSER_PROFILE = "text-v1"

#: 第一批支持的 text family 扩展名。
TEXT_EXTENSIONS = frozenset({".txt", ".text", ".md", ".markdown", ".rst", ".adoc", ".asciidoc"})

#: text/markdown 是单文档格式，全书只有一个逻辑坐标——沿用规格约定的哨兵值。
SINGLE_DOCUMENT_REF = "document"


class TextFormatError(RuntimeError):
    """text/markdown 源文件无法按合同解析（解码失败等）。"""


@dataclass(frozen=True)
class TextExtraction:
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    invisible_characters_removed: int
    #: headings | single_document —— 无标题文档只形成一个导航 section，
    #: 不代表作者定义了章节边界。
    structure_source: str


def _decode(raw_bytes: bytes) -> str:
    data = raw_bytes[3:] if raw_bytes.startswith(b"\xef\xbb\xbf") else raw_bytes
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as error:
        raise TextFormatError(f"文本文件不是合法 UTF-8，且不接受 errors=replace 兜底：{error}") from error
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _paragraph_blocks_from_sections(
    text_sections: tuple[TextSection, ...],
    config: ParserConfig,
) -> tuple[tuple[ExtractedSection, ...], int]:
    invisible_removed = 0
    result: list[ExtractedSection] = []
    for section in text_sections:
        blocks: list[SourceBlock] = []
        for paragraph in section.paragraphs:
            cleaned, removed = sanitize_extracted_text(paragraph.text)
            invisible_removed += removed
            normalized = normalize_text(cleaned, config)
            if len(normalized) < config.min_paragraph_characters:
                continue
            for chunk in split_normalized_block(normalized, config):
                blocks.append(
                    SourceBlock(
                        document_ref=SINGLE_DOCUMENT_REF,
                        text=chunk,
                        position=SourcePosition(
                            kind="text",
                            payload={"lineStart": paragraph.line_start, "lineEnd": paragraph.line_end},
                        ),
                    )
                )
        result.append(ExtractedSection(section_key=section.section_key, title=section.title, order=section.order, blocks=tuple(blocks)))
    return tuple(result), invisible_removed


def extract_text(path: Path, config: ParserConfig) -> TextExtraction:
    text = _decode(path.read_bytes())
    lines = tuple(text.split("\n"))
    headings = detect_headings(lines, path.suffix)
    text_sections = build_sections(lines, headings)
    extracted_sections, invisible_removed = _paragraph_blocks_from_sections(text_sections, config)

    first_heading_title = min(headings, key=lambda h: h.line_index).title if headings else None
    # text/markdown v1 不解析 frontmatter，因此显式 metadata 恒为 None——title 回退到首个
    # 文档标题，author/language 直接回退到 Unknown/und。
    doc_title = resolve_title(explicit=None, first_heading=first_heading_title, filename_stem=path.stem)

    if not headings:
        only = extracted_sections[0]
        extracted_sections = (
            ExtractedSection(section_key="ch01", title=doc_title, order=1, blocks=only.blocks),
        )
        structure_source = "single_document"
    else:
        structure_source = "headings"

    return TextExtraction(
        title=doc_title,
        author=resolve_author(None),
        language=resolve_language(None),
        sections=extracted_sections,
        invisible_characters_removed=invisible_removed,
        structure_source=structure_source,
    )


def to_extracted_document(extraction: TextExtraction) -> ExtractedDocument:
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


class TextAdapter:
    source_format = SOURCE_FORMAT
    parser_profile = PARSER_PROFILE

    def extract(self, path: Path, config: ParserConfig) -> ExtractedDocument:
        return to_extracted_document(extract_text(path, config))

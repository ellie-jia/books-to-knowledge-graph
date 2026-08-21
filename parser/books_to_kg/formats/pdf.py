"""PDF（带文本层）format adapter：唯一 pinned backend 是 `pypdf`。

不调用 `pdftotext`、pdfminer 或 Docling 作为静默 fallback；同一 fingerprint 只对应
`pypdf` 这一个后端。章节边界只来自 PDF 大纲（outline/bookmarks）到页码的映射，没有
大纲时整本书是一个 `single_document` section——不凭字体大小、粗细等排版启发式伪造
作者没有声明的章节（那类启发式在扫描版之外的真实场景里也常常出错）。

段落重建同理不用行末标点这类脆弱启发式：单纯按行落在页面上的位置分段——同一段落
内部相邻行的行距稳定，段落之间的行距明显更大（无论来自额外空行还是排版的段前/段后
间距），取一页内出现次数最多的行距作为"正常行距"，超过它的间隔就是分段点。
"""

from __future__ import annotations

import statistics
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from books_to_kg.config import DEFAULT_PDF_PARSER_CONFIG, PdfParserConfig
from books_to_kg.epub.blocks import normalize_text, split_normalized_block
from books_to_kg.metadata_fallback import resolve_author, resolve_language, resolve_title
from books_to_kg.source_blocks import (
    ExtractedDocument,
    ExtractedSection,
    ExtractionDiagnostics,
    SourceBlock,
    SourcePosition,
)
from books_to_kg.vendor.sanitize import sanitize_extracted_text

SOURCE_FORMAT = "pdf"
PARSER_PROFILE = "pdf-text-v1"
PDF_EXTENSIONS = frozenset({".pdf"})

#: 一页内相邻文本行的间距若超过"本页正常行距"这个倍数，判定为分段点。
_PARAGRAPH_GAP_MULTIPLIER = 1.4


@dataclass(frozen=True)
class PdfExtraction:
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    invisible_characters_removed: int
    structure_source: str  # outline | single_document
    page_count: int
    #: 有文字展示算子的页数——用于资格判定的空白页比例检查（Task 7）：聚合段落/字符
    #: 阈值可能被少数几页真正的正文页撑过，掩盖"大部分页面其实是扫描图片"的情况。
    non_empty_page_count: int
    #: None 表示提取成功，交给上层资格判定；非 None 是 adapter 自己已能确定的阻断原因。
    unsupported_reason: str | None


def _blocked(reason: str, *, page_count: int = 0, non_empty_page_count: int = 0) -> PdfExtraction:
    return PdfExtraction(
        title="",
        author="",
        language="",
        sections=(),
        invisible_characters_removed=0,
        structure_source="single_document",
        page_count=page_count,
        non_empty_page_count=non_empty_page_count,
        unsupported_reason=reason,
    )


def _document_ref(page_index: int) -> str:
    return f"page/{page_index + 1:06d}"


#: 页面样本太少、无法用众数可靠区分"正常行距"与"分段行距"时，退回按字号估计：
#: 正常行距一般在 1.0–1.3 倍字号之间，超过 2 倍字号视为分段。
_FONT_SIZE_GAP_MULTIPLIER = 2.0


def _collect_text_runs(page: Any) -> list[tuple[float, str, float]]:
    """按内容流顺序收集每次文本展示算子的 (baseline_y, text, font_size)。

    只用 `tm`（text matrix）取 y，不与 `cm` 相乘——本 adapter 只承诺处理未经旋转/缩放
    变换的常规页面；旋转页在 V1 会得到不可靠的分段，属于已知限制。
    """
    runs: list[tuple[float, str, float]] = []

    def visitor(text: str, cm: Any, tm: Any, font_dict: Any, font_size: Any) -> None:  # noqa: ANN401
        del cm, font_dict
        if text.strip():
            runs.append((tm[5], text, float(font_size) if font_size else 0.0))

    page.extract_text(visitor_text=visitor)
    return runs


def _group_into_paragraphs(runs: list[tuple[float, str, float]]) -> list[str]:
    if not runs:
        return []
    if len(runs) == 1:
        return [runs[0][1].strip()]

    gaps = [round(runs[i][0] - runs[i + 1][0], 1) for i in range(len(runs) - 1)]
    positive_gaps = [g for g in gaps if g > 0]
    if not positive_gaps:
        return [" ".join(text for _, text, _ in runs).strip()]

    # 众数只有在有足够重复样本、真能反映"大多数行距都相同"时才可靠；样本太少时
    # 众数会退化成某一个孤立的间距值本身，导致阈值恰好等于实际间距、永远判不出分段。
    counts = Counter(positive_gaps)
    most_common_gap, most_common_count = counts.most_common(1)[0]
    if most_common_count >= 2:
        threshold = most_common_gap * _PARAGRAPH_GAP_MULTIPLIER
    else:
        typical_font_size = statistics.median(fs for _, _, fs in runs if fs > 0) or 0.0
        threshold = (
            typical_font_size * _FONT_SIZE_GAP_MULTIPLIER if typical_font_size > 0 else min(positive_gaps) * _PARAGRAPH_GAP_MULTIPLIER
        )

    paragraphs: list[list[str]] = [[runs[0][1]]]
    for index in range(1, len(runs)):
        gap = runs[index - 1][0] - runs[index][0]
        if gap > threshold:
            paragraphs.append([runs[index][1]])
        else:
            paragraphs[-1].append(runs[index][1])
    return [" ".join(lines).strip() for lines in paragraphs]


def _flatten_outline(reader: PdfReader) -> list[tuple[str, int]]:
    """顶层大纲条目 → (标题, 0-based 页码)；无法解析目标页的条目跳过，不让整本书失败。"""
    entries: list[tuple[str, int]] = []
    try:
        outline = reader.outline
    except Exception:  # noqa: BLE001 — 大纲损坏不该拖垮整本书的解析
        return entries
    for item in outline:
        if isinstance(item, list):
            continue  # V1 只取顶层条目；嵌套子目录并入所在顶层章节
        title = item.get("/Title")
        if not title:
            continue
        try:
            page_number = reader.get_destination_page_number(item)
        except Exception:  # noqa: BLE001
            continue
        entries.append((str(title), page_number))
    return entries


def extract_pdf(path: Path, config: PdfParserConfig = DEFAULT_PDF_PARSER_CONFIG) -> PdfExtraction:
    source_bytes = path.stat().st_size
    if source_bytes > config.max_source_bytes:
        return _blocked("resource_limit_exceeded")

    try:
        reader = PdfReader(str(path), strict=False)
    except (PyPdfError, ValueError, OSError):
        return _blocked("malformed_source")

    if reader.is_encrypted:
        try:
            decrypt_result = reader.decrypt("")
        except Exception:  # noqa: BLE001
            decrypt_result = 0
        if not decrypt_result:
            return _blocked("protected_content")

    try:
        object_count = int(reader.trailer.get("/Size", 0))
    except Exception:  # noqa: BLE001
        object_count = 0
    if object_count > config.max_pdf_indirect_objects:
        return _blocked("resource_limit_exceeded")

    try:
        page_count = len(reader.pages)
    except (PyPdfError, ValueError, KeyError):
        return _blocked("malformed_source")
    if page_count > config.max_pdf_pages:
        return _blocked("resource_limit_exceeded", page_count=page_count)
    if page_count == 0:
        return _blocked("malformed_source")

    pages_paragraphs: list[list[str]] = []
    total_extracted_characters = 0
    non_empty_pages = 0
    for page in reader.pages:
        try:
            runs = _collect_text_runs(page)
        except (PyPdfError, ValueError):
            return _blocked("malformed_source", page_count=page_count)
        page_text_length = sum(len(text) for _, text, _ in runs)
        if page_text_length > config.max_extracted_characters_per_page:
            return _blocked("resource_limit_exceeded", page_count=page_count)
        total_extracted_characters += page_text_length
        if total_extracted_characters > config.max_extracted_characters_total:
            return _blocked("resource_limit_exceeded", page_count=page_count)
        if runs:
            non_empty_pages += 1
        pages_paragraphs.append(_group_into_paragraphs(runs))

    if non_empty_pages == 0:
        return _blocked("ocr_required", page_count=page_count)

    outline_entries = _flatten_outline(reader)

    invisible_removed = 0

    def make_blocks(page_index: int, paragraphs: list[str]) -> list[SourceBlock]:
        nonlocal invisible_removed
        blocks: list[SourceBlock] = []
        for block_index, raw in enumerate(paragraphs):
            cleaned, removed = sanitize_extracted_text(raw)
            invisible_removed += removed
            normalized = normalize_text(cleaned, config)
            if len(normalized) < config.min_paragraph_characters:
                continue
            for chunk in split_normalized_block(normalized, config):
                blocks.append(
                    SourceBlock(
                        document_ref=_document_ref(page_index),
                        text=chunk,
                        position=SourcePosition(
                            kind="pdf", payload={"pageNumber": page_index + 1, "blockIndex": block_index}
                        ),
                    )
                )
        return blocks

    if outline_entries:
        structure_source = "outline"
        sections: list[ExtractedSection] = []
        for order, (title, start_page) in enumerate(outline_entries, start=1):
            end_page = outline_entries[order][1] if order < len(outline_entries) else page_count
            end_page = max(end_page, start_page + 1)
            section_blocks: list[SourceBlock] = []
            for page_index in range(start_page, min(end_page, page_count)):
                section_blocks.extend(make_blocks(page_index, pages_paragraphs[page_index]))
            sections.append(
                ExtractedSection(section_key=f"ch{order:02d}", title=title.strip(), order=order, blocks=tuple(section_blocks))
            )
        first_heading_title: str | None = outline_entries[0][0]
    else:
        structure_source = "single_document"
        all_blocks: list[SourceBlock] = []
        for page_index, paragraphs in enumerate(pages_paragraphs):
            all_blocks.extend(make_blocks(page_index, paragraphs))
        sections = [ExtractedSection(section_key="ch01", title="", order=1, blocks=tuple(all_blocks))]
        first_heading_title = None

    info = reader.metadata
    explicit_title = (info.title if info and info.title else None) if info else None
    explicit_author = (info.author if info and info.author else None) if info else None
    title = resolve_title(explicit=explicit_title, first_heading=first_heading_title, filename_stem=path.stem)
    if structure_source == "single_document":
        sections = [ExtractedSection(section_key="ch01", title=title, order=1, blocks=sections[0].blocks)]

    return PdfExtraction(
        title=title,
        author=resolve_author(explicit_author),
        language=resolve_language(None),  # PDF /Info 没有标准 Language 键
        sections=tuple(sections),
        invisible_characters_removed=invisible_removed,
        structure_source=structure_source,
        page_count=page_count,
        non_empty_page_count=non_empty_pages,
        unsupported_reason=None,
    )


def to_extracted_document(extraction: PdfExtraction) -> ExtractedDocument:
    return ExtractedDocument(
        source_format=SOURCE_FORMAT,
        parser_profile=PARSER_PROFILE,
        title=extraction.title,
        author=extraction.author,
        language=extraction.language,
        sections=extraction.sections,
        diagnostics=ExtractionDiagnostics(
            invisible_characters_removed=extraction.invisible_characters_removed,
            extra={
                "structure_source": extraction.structure_source,
                "page_count": extraction.page_count,
                "non_empty_page_count": extraction.non_empty_page_count,
                "unsupported_reason": extraction.unsupported_reason,
            },
        ),
    )


class PdfAdapter:
    source_format = SOURCE_FORMAT
    parser_profile = PARSER_PROFILE

    def extract(self, path: Path, config: Any = DEFAULT_PDF_PARSER_CONFIG) -> ExtractedDocument:  # noqa: ANN401
        # registry/Protocol 统一签名传入的是共享 ParserConfig；PDF 用自己的
        # PdfParserConfig，忽略传入值，使用格式自身默认配置。
        return to_extracted_document(extract_pdf(path, DEFAULT_PDF_PARSER_CONFIG))

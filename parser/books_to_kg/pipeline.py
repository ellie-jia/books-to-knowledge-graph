"""串起 EPUB 解析全链路，产出 Book Package 的内存表示。

本模块只读输入文件，不写产物——落盘在 package_writer.py。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path

from books_to_kg.anchors import Anchor, ParagraphInput, build_anchors
from books_to_kg.config import AnyParserConfig, ParserConfig, default_parser_config_for_format, parser_descriptor
from books_to_kg.epub.chapters import NormalizedChapter
from books_to_kg.epub.encryption import EncryptionVerdict
from books_to_kg.formats.epub import PARSER_PROFILE as EPUB_PARSER_PROFILE
from books_to_kg.formats.epub import extract_epub
from books_to_kg.formats.epub import to_extracted_document as epub_to_extracted_document
from books_to_kg.formats.registry import get_adapter


@dataclass(frozen=True)
class ParseResult:
    book_key: str
    source_file: str
    source_sha256: str
    source_format: str
    parser_profile: str
    parser_fingerprint: str
    #: 创建 parser_fingerprint 的完整 canonical payload，作为历史事实持久化。
    parser_descriptor: dict
    title: str
    author: str
    language: str
    chapters: tuple[NormalizedChapter, ...]
    anchors: tuple[Anchor, ...]
    invisible_characters_removed: int
    traceability_status: str
    unsupported_reason: str | None
    #: 章节/结构边界的来源，格式各自的取值（EPUB 复用 nav_source 的取值：ncx/nav/none；
    #: PDF：outline/single_document；DOCX/HTML/text：headings/single_document）。
    structure_source: str
    #: 来源的物理单元数——EPUB 是 linear spine 条目数，PDF 是页数，DOCX/HTML/text 单文档
    #: 恒为 1。跨格式统一的"这个来源有多大"信号，供报告与后续容量类判定使用。
    physical_unit_count: int
    #: 格式专属诊断（内部沿用各 adapter `ExtractedDocument.diagnostics.extra` 的 snake_case
    #: 键）；report.py 把它投影进 parse-report.json 的 `formatDiagnostics.<format>`。
    format_diagnostics: dict = field(default_factory=dict)
    #: --- EPUB-only：保留原有类型化字段而非并入 format_diagnostics，
    #: 因为 eligibility.py 的 nav/spine 覆盖率检查读取的正是这些字段本身。ready 的默认值
    #: 让非 EPUB 格式的构造点不必逐一提供。---
    excluded_hrefs: tuple[str, ...] = ()
    #: 被排除文档中的正文字符数，用于按字符计算覆盖率
    excluded_body_character_count: int = 0
    kind_counts: dict[str, int] = field(default_factory=dict)
    nav_target_count: int = 0
    resolvable_nav_target_count: int = 0
    #: 目录来源：ncx | nav | none
    nav_source: str = "none"
    #: OPF 中全部 linear spine href，Gate 0 用它做集合级覆盖核对。
    linear_spine_hrefs: tuple[str, ...] = ()
    linear_spine_count: int = 0
    encryption_verdict: str = "none"


def with_verdict(result: ParseResult, status: str, reason: str | None) -> ParseResult:
    """用资格判定结果覆写状态。pipeline 不依赖 eligibility，避免循环导入。"""
    from dataclasses import replace

    return replace(result, traceability_status=status, unsupported_reason=reason)


def file_sha256(path: Path) -> str:
    """公开给 CLI 用：推导 bookKey 需要 hash，但不该为此把整本书解析两遍。"""
    return _file_sha256(path)


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return "sha256:" + digest.hexdigest()


def _parse_epub_source(path: Path, *, book_key: str, config: ParserConfig, source_sha: str) -> ParseResult:
    """EPUB 分支：直接复用 `formats.epub.extract_epub()` 的编排结果，不重新实现
    container/nav/interval 逻辑，字节不变（Task 2 的承诺）。"""
    parser_profile = EPUB_PARSER_PROFILE
    descriptor = parser_descriptor(config, source_format="epub", parser_profile=parser_profile)
    fingerprint = descriptor["parserFingerprint"]
    extraction = extract_epub(path, config)
    container = extraction.container
    format_diagnostics = epub_to_extracted_document(extraction).diagnostics.extra

    base = dict(
        book_key=book_key,
        source_file=path.name,
        source_sha256=source_sha,
        source_format="epub",
        parser_profile=parser_profile,
        parser_fingerprint=fingerprint,
        parser_descriptor=descriptor,
        title=container.title,
        author=container.author,
        language=container.language,
        linear_spine_hrefs=tuple(item.href for item in container.linear_spine),
        linear_spine_count=len(container.linear_spine),
        physical_unit_count=len(container.linear_spine),
        encryption_verdict=extraction.encryption_verdict.value,
        format_diagnostics=format_diagnostics,
        structure_source=extraction.nav_source,
    )

    if extraction.encryption_verdict is EncryptionVerdict.PROTECTED_CONTENT:
        # 受保护正文：中止该书，不产出任何锚点。错误信息不提供规避建议。
        return ParseResult(
            **base,
            chapters=(),
            anchors=(),
            excluded_hrefs=(),
            excluded_body_character_count=0,
            kind_counts={},
            nav_target_count=0,
            resolvable_nav_target_count=0,
            nav_source="none",
            invisible_characters_removed=0,
            traceability_status="unsupported",
            unsupported_reason="protected_content",
        )

    return ParseResult(
        **base,
        chapters=extraction.normalized.chapters,
        anchors=build_anchors(extraction.paragraphs),
        excluded_hrefs=extraction.normalized.excluded_hrefs,
        excluded_body_character_count=extraction.excluded_body_character_count,
        kind_counts=extraction.normalized.kind_counts,
        nav_target_count=extraction.nav_target_count,
        resolvable_nav_target_count=extraction.resolvable_nav_target_count,
        nav_source=extraction.nav_source,
        invisible_characters_removed=extraction.invisible_characters_removed,
        traceability_status="degraded",  # Task 12 的 ready 判定会覆写
        unsupported_reason=None,
    )


def _parse_non_epub_source(
    path: Path, *, book_key: str, config: ParserConfig, source_format: str, source_sha: str
) -> ParseResult:
    """text/html/docx/pdf 共同路径：经由 registry 拿到 adapter，把 `ExtractedDocument` 投影成
    `ParseResult`。text/html/docx 的 adapter 真的会使用调用方传入的 `config`（例如
    `min_paragraph_characters` 影响段落过滤），fingerprint 必须对应同一个对象；PDF adapter
    则完全忽略传入的 `config`、始终用自己的 `PdfParserConfig`（Task 6 已确立），这里的
    fingerprint 配置选择要如实反映这个差异，不能让两者的 fingerprint 与实际行为脱节。
    """
    adapter = get_adapter(source_format)
    fingerprint_config: AnyParserConfig = (
        default_parser_config_for_format(source_format) if source_format == "pdf" else config
    )
    descriptor = parser_descriptor(fingerprint_config, source_format=source_format, parser_profile=adapter.parser_profile)
    fingerprint = descriptor["parserFingerprint"]

    document = adapter.extract(path, config)
    diagnostics = document.diagnostics.extra
    unsupported_reason = diagnostics.get("unsupported_reason")
    structure_source = str(diagnostics.get("structure_source", ""))

    base = dict(
        book_key=book_key,
        source_file=path.name,
        source_sha256=source_sha,
        source_format=source_format,
        parser_profile=adapter.parser_profile,
        parser_fingerprint=fingerprint,
        parser_descriptor=descriptor,
        title=document.title,
        author=document.author,
        language=document.language,
        invisible_characters_removed=document.diagnostics.invisible_characters_removed,
        structure_source=structure_source,
        physical_unit_count=int(diagnostics.get("page_count", 1)),
        format_diagnostics=diagnostics,
    )

    if unsupported_reason is not None:
        # adapter 自己已判定阻断（如 PDF 的 ocr_required/malformed_source/protected_content/
        # resource_limit_exceeded）：不产出任何章节或锚点，与 EPUB 的 protected_content 早退一致。
        return ParseResult(
            **base,
            chapters=(),
            anchors=(),
            traceability_status="unsupported",
            unsupported_reason=unsupported_reason,
        )

    paragraphs = tuple(
        ParagraphInput(
            document_ref=block.document_ref,
            chapter_key=section.section_key,
            text=block.text,
            source_position=block.position,
        )
        for section in document.sections
        for block in section.blocks
    )
    chapters = tuple(
        NormalizedChapter(chapter_key=section.section_key, title=section.title, order=section.order, hrefs=())
        for section in document.sections
    )

    return ParseResult(
        **base,
        chapters=chapters,
        anchors=build_anchors(paragraphs),
        traceability_status="degraded",  # Task 7 之后由 evaluate_eligibility() 的判定覆写
        unsupported_reason=None,
    )


def parse_source(path: Path, *, book_key: str, config: ParserConfig, source_format: str) -> ParseResult:
    """按 `source_format` 路由到对应 format adapter；未注册格式抛出结构化
    `UnsupportedFormatError`（由 `formats.registry.get_adapter()` 统一产出）。"""
    source_sha = _file_sha256(path)
    if source_format == "epub":
        return _parse_epub_source(path, book_key=book_key, config=config, source_sha=source_sha)
    # get_adapter() 抛出结构化 UnsupportedFormatError；这里不重复维护一份格式清单。
    return _parse_non_epub_source(path, book_key=book_key, config=config, source_format=source_format, source_sha=source_sha)


def parse_epub(path: Path, *, book_key: str, config: ParserConfig) -> ParseResult:
    """兼容调用：委托 `parse_source()`。"""
    return parse_source(path, book_key=book_key, config=config, source_format="epub")

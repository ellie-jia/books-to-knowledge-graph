"""串起 EPUB 解析全链路，产出 Book Package 的内存表示。

本模块只读输入文件，不写产物——落盘在 package_writer.py。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor, build_anchors
from books_to_kg.config import ParserConfig, parser_descriptor
from books_to_kg.epub.chapters import NormalizedChapter
from books_to_kg.epub.encryption import EncryptionVerdict
from books_to_kg.formats.epub import PARSER_PROFILE as EPUB_PARSER_PROFILE
from books_to_kg.formats.epub import extract_epub
from books_to_kg.formats.protocol import UnsupportedFormatError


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
    excluded_hrefs: tuple[str, ...]
    #: 被排除文档中的正文字符数，用于按字符计算覆盖率
    excluded_body_character_count: int
    kind_counts: dict[str, int]
    nav_target_count: int
    resolvable_nav_target_count: int
    #: 目录来源：ncx | nav | none
    nav_source: str
    invisible_characters_removed: int
    #: OPF 中全部 linear spine href，Gate 0 用它做集合级覆盖核对。
    linear_spine_hrefs: tuple[str, ...]
    linear_spine_count: int
    traceability_status: str
    unsupported_reason: str | None
    encryption_verdict: str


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


def parse_source(path: Path, *, book_key: str, config: ParserConfig, source_format: str) -> ParseResult:
    """按 `source_format` 路由到对应 format adapter。

    当前只有 `epub` 注册了 adapter（见 `books_to_kg.formats.registry`）；`ParseResult` 仍是
    EPUB 形状的历史事实，尚未泛化——Task 7 才会把 EPUB-only 字段迁到
    `formatDiagnostics.epub`。这里直接复用 `formats.epub.extract_epub()` 的编排结果，
    不重新实现 container/nav/interval 逻辑。
    """
    if source_format != "epub":
        raise UnsupportedFormatError(source_format)

    parser_profile = EPUB_PARSER_PROFILE
    descriptor = parser_descriptor(config, source_format=source_format, parser_profile=parser_profile)
    fingerprint = descriptor["parserFingerprint"]
    source_sha = _file_sha256(path)
    extraction = extract_epub(path, config)
    container = extraction.container

    base = dict(
        book_key=book_key,
        source_file=path.name,
        source_sha256=source_sha,
        source_format=source_format,
        parser_profile=parser_profile,
        parser_fingerprint=fingerprint,
        parser_descriptor=descriptor,
        title=container.title,
        author=container.author,
        language=container.language,
        linear_spine_hrefs=tuple(item.href for item in container.linear_spine),
        linear_spine_count=len(container.linear_spine),
        encryption_verdict=extraction.encryption_verdict.value,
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


def parse_epub(path: Path, *, book_key: str, config: ParserConfig) -> ParseResult:
    """兼容调用：委托 `parse_source()`。"""
    return parse_source(path, book_key=book_key, config=config, source_format="epub")

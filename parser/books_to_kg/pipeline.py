"""串起 EPUB 解析全链路，产出 Book Package 的内存表示。

本模块只读输入文件，不写产物——落盘在 package_writer.py。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor, ParagraphInput, build_anchors
from books_to_kg.config import ParserConfig, parser_descriptor
from books_to_kg.epub.blocks import extract_blocks
from books_to_kg.epub.chapters import NormalizedChapter, normalize_chapters
from books_to_kg.epub.container import read_container
from books_to_kg.epub.encryption import EncryptionVerdict, classify_encryption
from books_to_kg.epub.intervals import build_intervals
from books_to_kg.epub.nav import read_nav_targets


@dataclass(frozen=True)
class ParseResult:
    book_key: str
    source_file: str
    source_sha256: str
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


def parse_epub(path: Path, *, book_key: str, config: ParserConfig) -> ParseResult:
    descriptor = parser_descriptor(config)
    fingerprint = descriptor["parserFingerprint"]
    source_sha = _file_sha256(path)
    container = read_container(path, config)
    verdict = classify_encryption(container)

    base = dict(
        book_key=book_key,
        source_file=path.name,
        source_sha256=source_sha,
        parser_fingerprint=fingerprint,
        parser_descriptor=descriptor,
        title=container.title,
        author=container.author,
        language=container.language,
        linear_spine_hrefs=tuple(item.href for item in container.linear_spine),
        linear_spine_count=len(container.linear_spine),
        encryption_verdict=verdict.value,
    )

    if verdict is EncryptionVerdict.PROTECTED_CONTENT:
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

    targets, nav_source = read_nav_targets(container)
    intervals = build_intervals(container, targets)
    normalized = normalize_chapters(intervals)

    paragraphs: list[ParagraphInput] = []
    sanitized_removed = 0
    for chapter in normalized.chapters:
        for href in chapter.hrefs:
            texts, removed = extract_blocks(container.read_text(href), config)
            sanitized_removed += removed
            for text in texts:
                paragraphs.append(
                    ParagraphInput(spine_href=href, chapter_key=chapter.chapter_key, text=text)
                )

    # 被排除文档也要量一次正文，否则无法判断"未编目内容占多少"
    excluded_characters = 0
    for href in normalized.excluded_hrefs:
        texts, removed = extract_blocks(container.read_text(href), config)
        sanitized_removed += removed
        excluded_characters += sum(len(text) for text in texts)

    return ParseResult(
        **base,
        chapters=normalized.chapters,
        anchors=build_anchors(tuple(paragraphs)),
        excluded_hrefs=normalized.excluded_hrefs,
        excluded_body_character_count=excluded_characters,
        kind_counts=normalized.kind_counts,
        nav_target_count=len(targets),
        resolvable_nav_target_count=sum(1 for target in targets if target.resolvable),
        nav_source=nav_source,
        invisible_characters_removed=sanitized_removed,
        traceability_status="degraded",  # Task 12 的 ready 判定会覆写
        unsupported_reason=None,
    )

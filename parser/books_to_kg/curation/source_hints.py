"""把 Book Map 中可读的来源提示（chapterHint/rangeHint/quoteHint）解析为当前锚点。

没有模糊章节匹配、没有序号兜底：提示错了就是错了，由 Agent 回去修改 Book Map 声明。
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass

from books_to_kg.curation.book_package import CurationBookPackage, CurationChapter
from books_to_kg.resolver.config import (
    DEFAULT_RESOLVER_CONFIG,
    normalize_for_matching,
    resolver_fingerprint,
)
from books_to_kg.resolver.lock import SourceLabelDeclaration

RANGE_HINT = re.compile(r"^p([0-9]{3,})-p([0-9]{3,})$")
SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
RESOLVER_FINGERPRINT = re.compile(r"^resolver_[0-9a-f]{12}$")


class SourceHintError(RuntimeError):
    """来源提示解析失败：未知章节、越界范围，或 quoteHint 不在所选范围内。"""


def require_string(row: object, key: str) -> str:
    if not isinstance(row, dict) or not isinstance(row.get(key), str) or not row[key]:
        raise SourceHintError(f"source manifest 的 {key} 必须是非空字符串")
    return row[key]


def require_sha256(row: object, key: str) -> str:
    value = require_string(row, key)
    if SHA256.fullmatch(value) is None:
        raise SourceHintError(f"source manifest 的 {key} 必须是完整 SHA-256")
    return value


def require_pattern(row: object, key: str, pattern: re.Pattern[str]) -> str:
    value = require_string(row, key)
    if pattern.fullmatch(value) is None:
        raise SourceHintError(f"source manifest 的 {key} 格式无效")
    return value


@dataclass(frozen=True)
class BookMapSource:
    label: str
    chapter_hint: str
    range_hint: str
    quote_hint: str


@dataclass(frozen=True)
class ValidatedSourceManifest:
    book_key: str
    book_map_fingerprint: str
    book_map_file_sha256: str
    anchor_resolver_fingerprint: str
    sources: tuple[BookMapSource, ...]


def parse_validated_source_manifest(
    raw_bytes: bytes,
    expected_book_key: str,
) -> ValidatedSourceManifest:
    raw = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(raw, dict):
        raise SourceHintError("source manifest 根节点必须是 JSON object")
    if raw.get("schemaVersion") != 1:
        raise SourceHintError("source manifest schemaVersion 不受支持")
    if raw.get("bookKey") != expected_book_key:
        raise SourceHintError("source manifest bookKey 与命令参数不一致")
    source_rows = raw.get("sources")
    if not isinstance(source_rows, list):
        raise SourceHintError("source manifest 缺少 sources 数组")
    sources = tuple(
        BookMapSource(
            label=require_string(row, "label"),
            chapter_hint=require_string(row, "chapterHint"),
            range_hint=require_string(row, "rangeHint"),
            quote_hint=require_string(row, "quoteHint"),
        )
        for row in source_rows
    )
    return ValidatedSourceManifest(
        book_key=expected_book_key,
        book_map_fingerprint=require_sha256(raw, "bookMapFingerprint"),
        book_map_file_sha256=require_sha256(raw, "bookMapFileSha256"),
        anchor_resolver_fingerprint=require_pattern(
            raw,
            "anchorResolverFingerprint",
            RESOLVER_FINGERPRINT,
        ),
        sources=sources,
    )


def normalize_chapter_title(value: str) -> str:
    """章节标题匹配用规范化：NFKC + casefold + 空白折叠，保留标点。

    与 quote 匹配刻意使用不同的规范化——章节标题里的标点（如冒号）是标题的一部分，
    抹掉会让本应不同的两个标题被误判为同一章。
    """
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value).casefold()).strip()


def resolve_source_hints(
    package: CurationBookPackage,
    sources: tuple[BookMapSource, ...],
) -> list[SourceLabelDeclaration]:
    chapters_by_title: dict[str, list[CurationChapter]] = {}
    for chapter in package.chapters:
        chapters_by_title.setdefault(normalize_chapter_title(chapter.title), []).append(chapter)

    declarations: list[SourceLabelDeclaration] = []
    for source in sources:
        matches = chapters_by_title.get(normalize_chapter_title(source.chapter_hint), [])
        if len(matches) != 1:
            raise SourceHintError(f"{source.label}: chapterHint 必须唯一命中一个章节")
        match = RANGE_HINT.fullmatch(source.range_hint)
        if match is None:
            raise SourceHintError(f"{source.label}: rangeHint 格式无效")
        start, end = (int(value) for value in match.groups())
        chapter = matches[0]
        if start < 1 or end < start or end > len(chapter.anchors):
            raise SourceHintError(f"{source.label}: rangeHint 超出章节范围")
        selected = chapter.anchors[start - 1 : end]
        normalized_quote = normalize_for_matching(source.quote_hint)
        normalized_span = normalize_for_matching("\n\n".join(a.text for a in selected))
        if not normalized_quote or normalized_quote not in normalized_span:
            raise SourceHintError(f"{source.label}: quoteHint 未连续出现在所选范围")
        declarations.append(
            SourceLabelDeclaration(
                label=source.label,
                anchor_ids=tuple(anchor.anchor_id for anchor in selected),
                quote_hint=source.quote_hint,
            )
        )
    return declarations


def resolve_validated_source_manifest(
    package: CurationBookPackage,
    manifest: ValidatedSourceManifest,
) -> list[SourceLabelDeclaration]:
    """先核对 Resolver fingerprint，再解析——过期的 manifest 不该产生看似成功的锁。"""
    current_fingerprint = resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    if manifest.anchor_resolver_fingerprint != current_fingerprint:
        raise SourceHintError(
            "source manifest 的 anchorResolverFingerprint 已过期"
            f"（{manifest.anchor_resolver_fingerprint} != {current_fingerprint}），需要重新生成"
        )
    return resolve_source_hints(package, manifest.sources)

"""P0-C 本地 curation 命令的核心逻辑；`cli.py` 只负责 argparse 包装与 stdio。

`run_lock_internal` 是唯一真正调用 `create_lock`/`migrate_lock` 的入口，只读
`compiled/`，从不触碰 `book-map.yaml` 或写任何 tracked 文件——候选 lock 只返回给
调用方，落盘由 TypeScript `lock-book` 编排器负责（比较后原子写入）。
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from books_to_kg.curation.book_package import read_book_package
from books_to_kg.curation.source_hints import (
    parse_validated_source_manifest,
    resolve_validated_source_manifest,
)
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.lock import create_lock, migrate_lock, read_lock

#: 需要 Agent 回读确认、不会被自动提升为 confirmed 的迁移状态。
ISOLATED_MIGRATION_STATUSES = frozenset({"changed", "ambiguous", "missing"})


class LockInternalError(RuntimeError):
    """lock-internal 输入不合法或无法建立/迁移 lock；调用方应映射为退出码 2。"""


@dataclass(frozen=True)
class LockInternalResult:
    #: 候选 lock，canonical dict 形态，与 anchorsLockSchema 对齐。
    lock: dict
    isolated_labels: tuple[str, ...]


def run_lock_internal(
    *,
    compiled_root: Path,
    book_key: str,
    source_manifest_bytes: bytes,
    previous_lock_path: Path | None,
    confirmed_labels: frozenset[str] = frozenset(),
) -> LockInternalResult:
    package_dir = compiled_root / "books" / book_key
    package = read_book_package(package_dir)
    manifest = parse_validated_source_manifest(source_manifest_bytes, book_key)
    declarations = resolve_validated_source_manifest(package, manifest)

    previous_lock: dict | None = None
    if previous_lock_path is not None and previous_lock_path.is_file():
        previous_lock = read_lock(previous_lock_path)

    if confirmed_labels and previous_lock is None:
        raise LockInternalError("--confirm 只能在已存在上一版 lock 时使用")

    source_sha256 = package.manifest["sourceSha256"]
    parser_fingerprint = package.manifest["parserFingerprint"]

    if previous_lock is None:
        lock = create_lock(
            declarations,
            package.anchors,
            source_sha256=source_sha256,
            parser_fingerprint=parser_fingerprint,
            config=DEFAULT_RESOLVER_CONFIG,
        )
    else:
        lock = migrate_lock(
            previous_lock,
            declarations,
            package.anchors,
            source_sha256=source_sha256,
            parser_fingerprint=parser_fingerprint,
            config=DEFAULT_RESOLVER_CONFIG,
            agent_confirmed_labels=confirmed_labels,
        )

    isolated_labels = tuple(
        sorted(
            label
            for label, entry in lock.items()
            if entry["migration"]["status"] in ISOLATED_MIGRATION_STATUSES
        )
    )
    return LockInternalResult(lock=lock, isolated_labels=isolated_labels)

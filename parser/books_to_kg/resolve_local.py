"""本地来源解析：把 sourceKey 解析回本地原文（规格 §6.10、§8.7、决定五）。

`dist/data`（产物）与 `local-sources/`（本地专属正文）是两个独立分区：产物只含
限长引文，完整原文只存在于本地机器上、绝不进版本控制（见
copyright-and-source-boundaries.md）。这个模块把两者拼起来：先在 dist/data 里
找到 sourceKey 对应的 anchorIds 与逐书指纹，再去 local-sources 里按指纹配对、
按 anchorId 取回段落正文。

三个规格状态名（§6.10）：
    READY        本地来源存在且逐书 localSourceFingerprint 匹配
    UNAVAILABLE  未发现项目，或 local-sources/ 内没有这本书
    MISMATCH     本地来源存在但指纹不同

降级（后两种）是运行环境问题——产物是对的，只是这台机器上没有可用的本地原文。
`LocalSourceError` 是结构错误——产物或策展本身有问题，绝不能混进降级：
    - dist/data 缺失或损坏 → 连解析目标都不存在；
    - sourceKey 在 sources.json 中不存在 → 结构错误；
    - 指纹相同却在章节切片里找不到 anchorId → 产物内部不一致。

绝不允许用 chapterKey 或段落序号兜底定位（规格 §6.7 明文禁止）：指纹不匹配意味着
本地正文已经是另一个版本，"尽力而为"会返回错误的原文，且看不出错。
"""

from __future__ import annotations

import json
import hashlib
import re
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Any

from books_to_kg.book_write_lock import workspace_activation_lock

# UUIDv7：与 TypeScript 侧 collectionIdSchema 同一约束（版本位 7、variant 位 [89ab]）。
_UUID_V7 = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
# 与 cli.py 的 BOOK_KEY_PATTERN、TypeScript 侧 semanticKeySchema 保持一致的 kebab-case。
_BOOK_KEY = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
# 与 TypeScript 侧 chapterKeySchema 一致：chapterKey 会被拼进本地文件路径，
# 收紧字符集是为了收窄注入面（规格 §8.2），不是随口约定。
_CHAPTER_KEY = re.compile(r"^ch[0-9]{2,}$")
_ROUTE_KEY = re.compile(r"^[a-z][a-z0-9-]*--[a-z0-9]{6}$")
_LOCAL_SOURCE_FINGERPRINT = re.compile(r"^lsrc_[a-f0-9]{12}$")
_ANCHOR_ID = re.compile(r"^pa_[a-z0-9]+$")
_SHA256 = re.compile(r"^sha256:[a-f0-9]{64}$")

_PROJECT_PACKAGE_NAME = "books-to-knowledge-graph"


class LocalSourceStatus(Enum):
    READY = "ready"
    UNAVAILABLE = "unavailable"
    MISMATCH = "mismatch"


class LocalSourceError(Exception):
    """产物或策展本身的结构错误。绝不能当成降级处理——降级意味着"换台机器就好了"，
    而结构错误是一次真正的编译或策展 bug。"""


@dataclass(frozen=True)
class LocalSourceResult:
    status: LocalSourceStatus
    paragraphs: tuple[str, ...] = ()
    chapter_title: str | None = None


def find_project_root(start: Path) -> Path | None:
    """从 `start` 向上找项目根：判据是项目 package manifest。找不到返回 None。

    规格 §13 的降级条件是"无法发现项目"，所以调用方（CLI）必须自己向上找根，
    不接受显式的 `--workspace`。不能拿 `dist/data/index.json` 当项目标记：项目存在但
    dist 损坏时必须报告结构错误，而不是误报为"换台机器就好"的环境降级。
    """
    current = start.resolve()
    while True:
        package_path = current / "package.json"
        if package_path.is_file():
            try:
                package = _read_json(package_path)
            except (OSError, json.JSONDecodeError):
                package = None
            if isinstance(package, dict) and package.get("name") == _PROJECT_PACKAGE_NAME:
                return current
        parent = current.parent
        if parent == current:
            return None
        current = parent


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _require_dist_data(root: Path) -> Path:
    dist_data = root / "dist" / "data"
    if not (dist_data / "index.json").is_file():
        raise LocalSourceError(f"dist/data 不存在或缺少 index.json：{dist_data}")
    return dist_data


def _resolve_route_key(dist_data: Path, collection_id: str) -> str:
    if not _UUID_V7.fullmatch(collection_id):
        raise LocalSourceError(
            f"Collection 必须是不可变的 UUIDv7，不能是 routeKey 或其它字符串：{collection_id!r}"
        )
    index_path = dist_data / "index.json"
    try:
        index = _read_json(index_path)
    except (OSError, json.JSONDecodeError) as error:
        raise LocalSourceError(f"{index_path} 无法解析：{error}") from error

    collections = index.get("collections", []) if isinstance(index, dict) else []
    for entry in collections:
        if isinstance(entry, dict) and entry.get("collectionId") == collection_id:
            route_key = entry.get("routeKey")
            if not isinstance(route_key, str) or not _ROUTE_KEY.fullmatch(route_key):
                raise LocalSourceError(f"{index_path} 中 collectionId={collection_id} 缺少合法 routeKey")
            return route_key
    raise LocalSourceError(f"{index_path} 中不存在 collectionId={collection_id}")


def _split_source_key(source: str) -> tuple[str, str]:
    book_key, separator, label = source.partition("/")
    if not separator or not book_key or not label:
        raise LocalSourceError(f"source 必须是 <bookKey>/<sourceLabel> 形态：{source!r}")
    if not _BOOK_KEY.fullmatch(book_key):
        raise LocalSourceError(f"非法 bookKey：{book_key!r}")
    return book_key, label


def _find_source_span(dist_data: Path, route_key: str, source: str) -> dict[str, Any]:
    sources_path = dist_data / "collections" / route_key / "sources.json"
    try:
        sources = _read_json(sources_path)
    except (OSError, json.JSONDecodeError) as error:
        raise LocalSourceError(f"{sources_path} 无法解析：{error}") from error
    if not isinstance(sources, list):
        raise LocalSourceError(f"{sources_path} 不是合法的来源列表")

    for span in sources:
        if isinstance(span, dict) and span.get("key") == source:
            return span
    raise LocalSourceError(f"sourceKey 不存在：{source}")


def _dist_local_source_fingerprint(dist_data: Path, book_key: str) -> str:
    book_path = dist_data / "books" / f"{book_key}.json"
    try:
        book = _read_json(book_path)
    except (OSError, json.JSONDecodeError) as error:
        raise LocalSourceError(f"{book_path} 无法解析：{error}") from error
    fingerprint = book.get("localSourceFingerprint") if isinstance(book, dict) else None
    if not isinstance(fingerprint, str) or not _LOCAL_SOURCE_FINGERPRINT.fullmatch(fingerprint):
        raise LocalSourceError(f"{book_path} 缺少 localSourceFingerprint")
    return fingerprint


def _find_chapter_entry(
    local_index: dict[str, Any], local_book_dir: Path, chapter_key: str
) -> tuple[Path, str]:
    chapters = local_index.get("chapters")
    if not isinstance(chapters, list):
        raise LocalSourceError(f"{local_book_dir / 'index.json'} 缺少 chapters 数组")
    entry = next(
        (c for c in chapters if isinstance(c, dict) and c.get("chapterKey") == chapter_key),
        None,
    )
    if entry is None:
        raise LocalSourceError(f"local-sources 的 index.json 中缺少章节 {chapter_key}")
    path_value = entry.get("path")
    expected_sha256 = entry.get("sha256")
    if not isinstance(path_value, str) or not re.fullmatch(r"chapters/[a-z0-9-]+\.json", path_value):
        raise LocalSourceError(f"章节 {chapter_key} 缺少合法的 path 字段")
    if not isinstance(expected_sha256, str) or not _SHA256.fullmatch(expected_sha256):
        raise LocalSourceError(f"章节 {chapter_key} 缺少合法的 sha256 字段")

    resolved_root = local_book_dir.resolve()
    shard_path = (local_book_dir / path_value).resolve()
    if not shard_path.is_relative_to(resolved_root):
        raise LocalSourceError(f"章节路径逃出了 local-sources 目录：{path_value}")
    return shard_path, expected_sha256


def _canonical_sha256(value: Any) -> str:
    canonical = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return f"sha256:{hashlib.sha256(canonical.encode('utf-8')).hexdigest()}"


def _validate_shard(
    shard: Any,
    *,
    shard_path: Path,
    expected_sha256: str,
    book_key: str,
    chapter_key: str,
) -> tuple[str, list[dict[str, Any]]]:
    if _canonical_sha256(shard) != expected_sha256:
        raise LocalSourceError(f"{shard_path} 的 canonical sha256 与 index.json 不一致")
    if not isinstance(shard, dict):
        raise LocalSourceError(f"{shard_path} 不是合法的 JSON 对象")
    if shard.get("bookKey") != book_key or shard.get("chapterKey") != chapter_key:
        raise LocalSourceError(f"{shard_path} 的 bookKey/chapterKey 与请求不一致")
    title = shard.get("title")
    paragraphs = shard.get("paragraphs")
    if not isinstance(title, str) or not title:
        raise LocalSourceError(f"{shard_path} 缺少合法 title")
    if not isinstance(paragraphs, list) or not paragraphs:
        raise LocalSourceError(f"{shard_path} 缺少 paragraphs 数组")

    validated: list[dict[str, Any]] = []
    seen_anchors: set[str] = set()
    seen_orders: set[int] = set()
    for position, paragraph in enumerate(paragraphs):
        if not isinstance(paragraph, dict):
            raise LocalSourceError(f"{shard_path} 的 paragraphs[{position}] 不是对象")
        anchor_id = paragraph.get("anchorId")
        order = paragraph.get("order")
        text = paragraph.get("text")
        if not isinstance(anchor_id, str) or not _ANCHOR_ID.fullmatch(anchor_id):
            raise LocalSourceError(f"{shard_path} 的 paragraphs[{position}] 缺少合法 anchorId")
        if not isinstance(order, int) or isinstance(order, bool) or order <= 0:
            raise LocalSourceError(f"{shard_path} 的 paragraphs[{position}] 缺少合法 order")
        if not isinstance(text, str) or not text:
            raise LocalSourceError(f"{shard_path} 的 paragraphs[{position}] 缺少合法 text")
        if anchor_id in seen_anchors or order in seen_orders:
            raise LocalSourceError(f"{shard_path} 含重复 anchorId 或 order")
        seen_anchors.add(anchor_id)
        seen_orders.add(order)
        validated.append(paragraph)
    return title, validated


def resolve_local_source(
    root: Path,
    *,
    collection_id: str,
    source: str,
    context: str,
) -> LocalSourceResult:
    """把 sourceKey 解析到本地原文。`root` 必须是已发现的项目根（`find_project_root` 的结果）。

    整个函数体在一次 shared activation lock 内执行（决定七）：`dist/data` 与
    `local-sources/` 的多个文件必须来自同一次发布，不能读到激活事务重命名到一半的
    中间状态。`BookLockContentionError`（激活正在进行）不在这里捕获，由调用方决定
    如何呈现——那是"暂时不可用，请稍后重试"，与 `LocalSourceError` 的结构错误语义不同。
    """
    if context not in ("span", "chapter"):
        raise LocalSourceError(f"context 必须是 span 或 chapter：{context!r}")

    with workspace_activation_lock(root, mode="shared", operation="resolve", language="python"):
        return _resolve_local_source_locked(root, collection_id=collection_id, source=source, context=context)


def _resolve_local_source_locked(
    root: Path,
    *,
    collection_id: str,
    source: str,
    context: str,
) -> LocalSourceResult:
    dist_data = _require_dist_data(root)
    route_key = _resolve_route_key(dist_data, collection_id)
    book_key, _label = _split_source_key(source)

    span = _find_source_span(dist_data, route_key, source)
    chapter_key = span.get("chapterKey")
    anchor_ids = span.get("anchorIds")
    if (
        span.get("bookKey") != book_key
        or not isinstance(chapter_key, str)
        or not isinstance(anchor_ids, list)
        or not anchor_ids
        or any(not isinstance(anchor_id, str) or not _ANCHOR_ID.fullmatch(anchor_id) for anchor_id in anchor_ids)
        or len(set(anchor_ids)) != len(anchor_ids)
    ):
        raise LocalSourceError(f"sources.json 中 {source} 的记录结构不完整")
    if not _CHAPTER_KEY.fullmatch(chapter_key):
        raise LocalSourceError(f"非法 chapterKey：{chapter_key!r}")

    dist_fingerprint = _dist_local_source_fingerprint(dist_data, book_key)

    local_book_dir = root / "local-sources" / "books" / book_key
    local_index_path = local_book_dir / "index.json"
    if not local_index_path.is_file():
        return LocalSourceResult(status=LocalSourceStatus.UNAVAILABLE)

    try:
        local_index = _read_json(local_index_path)
    except (OSError, json.JSONDecodeError) as error:
        raise LocalSourceError(f"{local_index_path} 无法解析：{error}") from error
    if not isinstance(local_index, dict):
        raise LocalSourceError(f"{local_index_path} 不是合法的 JSON 对象")

    local_fingerprint = local_index.get("localSourceFingerprint")
    if local_index.get("bookKey") != book_key:
        raise LocalSourceError(f"{local_index_path} 的 bookKey 与请求不一致")
    if not isinstance(local_fingerprint, str) or not _LOCAL_SOURCE_FINGERPRINT.fullmatch(local_fingerprint):
        raise LocalSourceError(f"{local_index_path} 缺少 localSourceFingerprint")

    # 指纹不匹配：本地正文已经是另一个版本。绝不能靠 chapterKey/段落序号兜底猜一个
    # "看起来对"的答案——那会返回错误的原文，且看不出错（规格 §6.7）。
    if local_fingerprint != dist_fingerprint:
        return LocalSourceResult(status=LocalSourceStatus.MISMATCH)

    shard_path, expected_sha256 = _find_chapter_entry(local_index, local_book_dir, chapter_key)
    if not shard_path.is_file():
        raise LocalSourceError(f"index.json 列出的章节文件不存在：{shard_path}")

    try:
        shard = _read_json(shard_path)
    except (OSError, json.JSONDecodeError) as error:
        raise LocalSourceError(f"{shard_path} 无法解析：{error}") from error
    chapter_title, shard_paragraphs = _validate_shard(
        shard,
        shard_path=shard_path,
        expected_sha256=expected_sha256,
        book_key=book_key,
        chapter_key=chapter_key,
    )

    paragraph_by_anchor = {
        p["anchorId"]: p["text"] for p in shard_paragraphs
    }
    texts: list[str] = []
    for anchor_id in anchor_ids:
        if anchor_id not in paragraph_by_anchor:
            # 指纹相同却找不到 anchorId：产物内部不一致，必须报错而不是返回空。
            raise LocalSourceError(
                f"章节 {chapter_key} 中找不到 anchorId {anchor_id}（指纹已匹配，说明产物内部不一致）"
            )
        texts.append(paragraph_by_anchor[anchor_id])

    if context == "chapter":
        ordered = sorted(shard_paragraphs, key=lambda paragraph: paragraph["order"])
        return LocalSourceResult(
            status=LocalSourceStatus.READY,
            paragraphs=tuple(paragraph["text"] for paragraph in ordered),
            chapter_title=chapter_title,
        )

    return LocalSourceResult(
        status=LocalSourceStatus.READY,
        paragraphs=tuple(texts),
        chapter_title=chapter_title,
    )

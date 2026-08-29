"""本地来源解析：三个规格状态名 + 结构错误与降级的分界（决定五）。"""

import json
import hashlib
import threading

import pytest

import books_to_kg.resolve_local as resolve_local_module
from books_to_kg.book_write_lock import BookLockContentionError, workspace_activation_lock
from books_to_kg.resolve_local import (
    LocalSourceError,
    LocalSourceStatus,
    find_project_root,
    resolve_local_source,
)

COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa"
ROUTE_KEY = "demo-route--a1b2c3"


def _canonical_sha256(value):
    canonical = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return f"sha256:{hashlib.sha256(canonical.encode('utf-8')).hexdigest()}"


def _workspace(tmp_path, *, fingerprint="lsrc_aaaaaaaaaaaa", dist_fingerprint=None):
    """搭一个最小 workspace：dist/data 一侧 + local-sources 一侧。"""
    (tmp_path / "package.json").write_text(
        json.dumps({"name": "books-to-knowledge-graph"}),
        encoding="utf-8",
    )
    dist = tmp_path / "dist" / "data"
    (dist / "collections" / ROUTE_KEY).mkdir(parents=True)
    (dist / "books").mkdir(parents=True)
    # index.json 提供 collectionId → routeKey 映射：CLI 收到的是 UUID
    (dist / "index.json").write_text(
        json.dumps(
            {"schemaVersion": 1, "collections": [{"collectionId": COLLECTION_ID, "routeKey": ROUTE_KEY}]}
        ),
        encoding="utf-8",
    )
    (dist / "books" / "advantage.json").write_text(
        json.dumps({"key": "advantage", "localSourceFingerprint": dist_fingerprint or fingerprint}),
        encoding="utf-8",
    )
    (dist / "collections" / ROUTE_KEY / "sources.json").write_text(
        json.dumps(
            [
                {
                    "key": "advantage/deadlock",
                    "bookKey": "advantage",
                    "chapterKey": "ch01",
                    "anchorIds": ["pa_aaa111"],
                }
            ]
        ),
        encoding="utf-8",
    )

    local = tmp_path / "local-sources" / "books" / "advantage"
    (local / "chapters").mkdir(parents=True)
    shard = {
        "bookKey": "advantage",
        "chapterKey": "ch01",
        "title": "第一章",
        "paragraphs": [
            {"anchorId": "pa_aaa000", "order": 1, "text": "前一段。"},
            {"anchorId": "pa_aaa111", "order": 2, "text": "目标段落正文。"},
            {"anchorId": "pa_aaa222", "order": 3, "text": "后一段。"},
        ],
    }
    (local / "index.json").write_text(
        json.dumps(
            {
                "bookKey": "advantage",
                "localSourceFingerprint": fingerprint,
                "chapters": [
                    {
                        "chapterKey": "ch01",
                        "title": "第一章",
                        "path": "chapters/ch01.json",
                        "sha256": _canonical_sha256(shard),
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (local / "chapters" / "ch01.json").write_text(
        json.dumps(shard),
        encoding="utf-8",
    )
    return tmp_path


def _resolve(root, **kwargs):
    return resolve_local_source(root, collection_id=COLLECTION_ID, source="advantage/deadlock", **kwargs)


def test_span_context_returns_only_the_anchored_paragraphs(tmp_path):
    result = _resolve(_workspace(tmp_path), context="span")
    assert result.status is LocalSourceStatus.READY
    assert result.paragraphs == ("目标段落正文。",)


def test_chapter_context_returns_the_whole_chapter(tmp_path):
    result = _resolve(_workspace(tmp_path), context="chapter")
    assert result.status is LocalSourceStatus.READY
    assert len(result.paragraphs) == 3
    assert result.chapter_title == "第一章"


def test_collection_is_resolved_by_uuid_not_route_key(tmp_path):
    """规格 §14 用的是 `--collection <collectionId>`；routeKey 是产物路径，不是身份。"""
    with pytest.raises(LocalSourceError, match="Collection"):
        resolve_local_source(
            _workspace(tmp_path), collection_id=ROUTE_KEY, source="advantage/deadlock", context="span"
        )


def test_missing_local_sources_is_unavailable(tmp_path):
    import shutil

    workspace = _workspace(tmp_path)
    shutil.rmtree(workspace / "local-sources")
    result = _resolve(workspace, context="span")
    assert result.status is LocalSourceStatus.UNAVAILABLE
    assert result.paragraphs == ()


def test_fingerprint_mismatch_never_falls_back_to_chapter_key(tmp_path):
    """规格 §6.7 明文禁止用 chapterKey 或段落序号兜底定位。

    指纹不匹配意味着本地正文已经是另一个版本；"尽力而为"会返回**错误的原文**，且看不出错。
    """
    result = _resolve(_workspace(tmp_path, dist_fingerprint="lsrc_bbbbbbbbbbbb"), context="span")
    assert result.status is LocalSourceStatus.MISMATCH
    assert result.paragraphs == ()


def test_missing_dist_data_is_a_structural_error_not_a_degradation(tmp_path):
    """决定五：dist/data 缺失不是"本地原文不可用"，是连解析目标都不存在。

    报成降级会让一次真正的编译 bug 表现为"换台机器就好了"。
    """
    import shutil

    workspace = _workspace(tmp_path)
    shutil.rmtree(workspace / "dist")
    with pytest.raises(LocalSourceError, match="dist/data"):
        _resolve(workspace, context="span")


def test_unknown_source_key_is_a_structural_error(tmp_path):
    with pytest.raises(LocalSourceError, match="不存在"):
        resolve_local_source(
            _workspace(tmp_path), collection_id=COLLECTION_ID, source="advantage/nope", context="span"
        )


def test_anchor_missing_from_the_matching_chapter_is_a_structural_error(tmp_path):
    """指纹相同却找不到 anchorId，说明产物内部不一致，必须报错而不是返回空。"""
    workspace = _workspace(tmp_path)
    shard = workspace / "local-sources" / "books" / "advantage" / "chapters" / "ch01.json"
    data = json.loads(shard.read_text(encoding="utf-8"))
    data["paragraphs"] = [p for p in data["paragraphs"] if p["anchorId"] != "pa_aaa111"]
    shard.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(LocalSourceError, match="sha256|pa_aaa111"):
        _resolve(workspace, context="span")


def test_chapter_context_still_rejects_a_missing_target_anchor(tmp_path):
    workspace = _workspace(tmp_path)
    shard = workspace / "local-sources" / "books" / "advantage" / "chapters" / "ch01.json"
    data = json.loads(shard.read_text(encoding="utf-8"))
    data["paragraphs"] = [p for p in data["paragraphs"] if p["anchorId"] != "pa_aaa111"]
    shard.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(LocalSourceError, match="sha256|pa_aaa111"):
        _resolve(workspace, context="chapter")


def test_missing_listed_chapter_shard_is_a_structural_error(tmp_path):
    workspace = _workspace(tmp_path)
    shard = workspace / "local-sources" / "books" / "advantage" / "chapters" / "ch01.json"
    shard.unlink()

    with pytest.raises(LocalSourceError, match="章节文件不存在"):
        _resolve(workspace, context="span")


def test_route_key_from_index_cannot_escape_dist_data(tmp_path):
    workspace = _workspace(tmp_path)
    index_path = workspace / "dist" / "data" / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    index["collections"][0]["routeKey"] = "../../escape"
    index_path.write_text(json.dumps(index), encoding="utf-8")

    with pytest.raises(LocalSourceError, match="routeKey"):
        _resolve(workspace, context="span")


def test_project_root_is_discovered_by_walking_up(tmp_path):
    """规格 §13 的降级条件是"无法发现项目"，所以 CLI 必须自己向上找根，
    而不是要求调用方传 --workspace。"""
    workspace = _workspace(tmp_path)
    nested = workspace / "a" / "b" / "c"
    nested.mkdir(parents=True)
    assert find_project_root(nested) == workspace
    assert find_project_root(tmp_path.parent) is None


def test_each_status_has_its_own_exit_code(tmp_path, monkeypatch):
    from books_to_kg.cli import main

    workspace = _workspace(tmp_path)
    monkeypatch.chdir(workspace)
    args = ["resolve", "--collection", COLLECTION_ID, "--source", "advantage/deadlock"]
    assert main([*args, "--context", "span"]) == 0

    import shutil

    shutil.rmtree(workspace / "local-sources")
    assert main([*args, "--context", "span"]) == 3


def test_cli_reports_missing_dist_inside_a_project_as_structural_error(tmp_path, monkeypatch):
    from books_to_kg.cli import main

    workspace = _workspace(tmp_path)
    import shutil

    shutil.rmtree(workspace / "dist")
    nested = workspace / "nested"
    nested.mkdir()
    monkeypatch.chdir(nested)

    assert (
        main(
            [
                "resolve",
                "--collection",
                COLLECTION_ID,
                "--source",
                "advantage/deadlock",
                "--context",
                "span",
            ]
        )
        == 2
    )


def test_no_workspace_flag_is_exposed():
    """公开合同按规格是"发现项目"，不是"由调用方指定 workspace"。"""
    from books_to_kg.cli import build_parser

    resolve = next(
        action for action in build_parser()._subparsers._group_actions[0].choices.items()
        if action[0] == "resolve"
    )[1]
    assert "--workspace" not in resolve.format_help()


def test_resolve_raises_contention_while_an_exclusive_activate_is_in_progress(tmp_path):
    """决定七：activator 持有 exclusive activation lock 期间，reader 必须立即失败，
    不能读到发布事务重命名到一半的中间状态。"""
    workspace = _workspace(tmp_path)
    with workspace_activation_lock(workspace, mode="exclusive", operation="activate"):
        with pytest.raises(BookLockContentionError):
            _resolve(workspace, context="span")


def test_resolve_succeeds_while_another_shared_reader_holds_the_lock(tmp_path):
    """多个 shared reader（Resolver、本地服务、其它并发 resolve 调用）必须能并存。"""
    workspace = _workspace(tmp_path)
    holder_ready = threading.Event()
    release_holder = threading.Event()

    def hold_shared() -> None:
        with workspace_activation_lock(workspace, mode="shared", operation="other-reader"):
            holder_ready.set()
            release_holder.wait(timeout=5)

    holder = threading.Thread(target=hold_shared)
    holder.start()
    try:
        assert holder_ready.wait(timeout=5)
        result = _resolve(workspace, context="span")
        assert result.status is LocalSourceStatus.READY
    finally:
        release_holder.set()
        holder.join(timeout=5)


def test_resolve_holds_the_shared_lock_for_its_entire_multi_file_read(tmp_path, monkeypatch):
    """锁必须覆盖完整读取区间，不是只包在某一次文件读取外面。"""
    workspace = _workspace(tmp_path)
    entered_locked_region = threading.Event()
    release_locked_region = threading.Event()
    real_find_chapter_entry = resolve_local_module._find_chapter_entry

    def paused_find_chapter_entry(*args, **kwargs):
        entered_locked_region.set()
        release_locked_region.wait(timeout=5)
        return real_find_chapter_entry(*args, **kwargs)

    monkeypatch.setattr(resolve_local_module, "_find_chapter_entry", paused_find_chapter_entry)

    resolve_thread = threading.Thread(target=lambda: _resolve(workspace, context="span"))
    resolve_thread.start()
    try:
        assert entered_locked_region.wait(timeout=5)
        # resolve_local_source 仍在它自己的 shared 区间内部：并发 exclusive 尝试必须失败。
        with pytest.raises(BookLockContentionError):
            with workspace_activation_lock(workspace, mode="exclusive", operation="activate"):
                pass  # pragma: no cover
    finally:
        release_locked_region.set()
        resolve_thread.join(timeout=5)

    # resolve 完成、锁已释放后，exclusive 必须能立刻拿到。
    with workspace_activation_lock(workspace, mode="exclusive", operation="activate"):
        pass

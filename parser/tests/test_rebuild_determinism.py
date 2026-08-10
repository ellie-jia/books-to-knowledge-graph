"""Gate 2a：只保留原书与 curation/ 时，D1 产物可以逐字节重建。

样书不在版本控制内（受版权保护，见 copyright-and-source-boundaries.md §2.1）。
缺书时整个模块跳过，CI 不依赖它们。本地运行：
    uv run --directory parser pytest tests/test_rebuild_determinism.py -v -s
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = [
    ("advantage", "data/books/优势谈判.epub"),
    ("harvard", "data/books/哈佛商学院谈判课.epub"),
    ("soil-ecosystems", "data/gate-7-input/soil-ecosystems.epub"),
    ("urban-balcony-gardening", "data/gate-7-input/urban-balcony-gardening.epub"),
]
GATE1_COLLECTION_IDS = ["019d02d4-8a10-7a68-bc37-12825b7b3caa"]

pytestmark = pytest.mark.skipif(
    not (
        all((ROOT / relative_path).is_file() for _, relative_path in SAMPLES)
        and all(
            (ROOT / ".work" / "collections" / collection_id / "gate-1-assessment.yaml").is_file()
            and (ROOT / ".work" / "collections" / collection_id / "gate-1-report.json").is_file()
            for collection_id in GATE1_COLLECTION_IDS
        )
    ),
    reason="完整重建需要本地样书，以及仍使用 legacy Gate 1 的 Collection 当前 assessment/report",
)


def _tree_digest(root: Path) -> dict[str, str]:
    """相对路径 → 文件内容 hash；比较字节，不比较 mtime。"""
    return {
        str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _subprocess_env() -> dict[str, str]:
    env = os.environ.copy()
    # Node 测试和受限环境不能写用户级 ~/.cache/uv；项目内 cache 已被 .work/ 的 ignore 覆盖。
    env["UV_CACHE_DIR"] = str(ROOT / ".work" / "uv-cache")
    return env


def _analyze_and_compile(staging: Path, workspace: Path) -> None:
    env = _subprocess_env()
    shutil.copytree(ROOT / "curation", workspace / "curation")
    # The isolated workspace must contain the authoritative source inputs too:
    # the scanner deliberately rejects absolute files outside --workspace, and
    # the Compiler later verifies the same workspace-relative source inventory.
    for _, relative_path in SAMPLES:
        destination = workspace / relative_path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / relative_path, destination)
    for collection_id in GATE1_COLLECTION_IDS:
        source = ROOT / ".work" / "collections" / collection_id
        destination = workspace / ".work" / "collections" / collection_id
        destination.mkdir(parents=True, exist_ok=True)
        for filename in ("gate-1-assessment.yaml", "gate-1-report.json"):
            shutil.copy2(source / filename, destination / filename)
    for book_key, relative_path in SAMPLES:
        # 中文文件名无法派生稳定语义 key，且 --book-key 只接受单文件输入，因此必须逐本运行。
        subprocess.run(
            [
                "uv",
                "run",
                "--directory",
                "parser",
                "books-to-knowledge-graph",
                "analyze",
                relative_path,
                "--book-key",
                book_key,
                "--out",
                str(workspace / "compiled"),
                "--workspace",
                str(workspace),
            ],
            cwd=ROOT,
            env=env,
            check=True,
        )
    routes = sorted(
        path.name
        for path in (ROOT / "curation" / "collections").iterdir()
        if path.is_dir() and (path / "collection.yaml").is_file()
    )
    subprocess.run(
        ["node", "--import", "tsx", "packages/compiler/src/compile/cli.ts", "staging"]
        + [argument for route in routes for argument in ("--route", route)]
        + ["--workspace", str(workspace), "--staging", str(staging)],
        cwd=ROOT,
        env=env,
        check=True,
    )


def test_full_rebuild_is_byte_identical(tmp_path):
    before, after = tmp_path / "before", tmp_path / "after"

    _analyze_and_compile(before, tmp_path / "before-workspace")
    _analyze_and_compile(after, tmp_path / "after-workspace")

    assert _tree_digest(before) == _tree_digest(after)


def test_rebuild_keeps_identity_candidates_stable(tmp_path):
    """两本书 + Collection 的三份 ledger 候选不得在完整重建后漂移。"""
    before, after = tmp_path / "before", tmp_path / "after"

    _analyze_and_compile(before, tmp_path / "before-workspace")
    _analyze_and_compile(after, tmp_path / "after-workspace")

    pattern = "identity-next/**/identity.lock.next.json"
    before_candidates = sorted(
        (path.relative_to(before), path.read_bytes()) for path in before.glob(pattern)
    )
    after_candidates = sorted(
        (path.relative_to(after), path.read_bytes()) for path in after.glob(pattern)
    )
    # 每本书和每个正式 Collection 各一份。先断言数量，避免错误 glob 让两个空集合相等。
    route_count = sum(
        1
        for path in (ROOT / "curation" / "collections").iterdir()
        if path.is_dir() and (path / "collection.yaml").is_file()
    )
    assert len(before_candidates) == len(SAMPLES) + route_count
    assert before_candidates == after_candidates

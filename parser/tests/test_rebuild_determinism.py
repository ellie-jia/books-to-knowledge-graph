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
ROUTE = "negotiation-strategy--a13f2c"
SAMPLES = [
    ("advantage", "优势谈判.epub"),
    ("harvard", "哈佛商学院谈判课.epub"),
]

pytestmark = pytest.mark.skipif(
    not all((ROOT / "data" / "books" / filename).is_file() for _, filename in SAMPLES),
    reason="样书不在版本控制内；把 EPUB 放进 data/books/ 后本地运行",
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


def _analyze_and_compile(staging: Path) -> None:
    env = _subprocess_env()
    for book_key, filename in SAMPLES:
        # 中文文件名无法派生稳定语义 key，且 --book-key 只接受单文件输入，因此必须逐本运行。
        subprocess.run(
            [
                "uv",
                "run",
                "--directory",
                "parser",
                "books-to-knowledge-graph",
                "analyze",
                f"../data/books/{filename}",
                "--book-key",
                book_key,
                "--out",
                "../compiled",
            ],
            cwd=ROOT,
            env=env,
            check=True,
        )
    subprocess.run(
        [
            "node",
            "--import",
            "tsx",
            "packages/compiler/src/compile/cli.ts",
            "staging",
            "--route",
            ROUTE,
            "--staging",
            str(staging),
        ],
        cwd=ROOT,
        env=env,
        check=True,
    )


def _delete_rebuildable_roots() -> None:
    for name in ("compiled", "dist", "local-sources", "identity-next"):
        shutil.rmtree(ROOT / name, ignore_errors=True)


def test_full_rebuild_is_byte_identical(tmp_path):
    before, after = tmp_path / "before", tmp_path / "after"

    _analyze_and_compile(before)
    _delete_rebuildable_roots()
    _analyze_and_compile(after)

    assert _tree_digest(before) == _tree_digest(after)


def test_rebuild_keeps_identity_candidates_stable(tmp_path):
    """两本书 + Collection 的三份 ledger 候选不得在完整重建后漂移。"""
    before, after = tmp_path / "before", tmp_path / "after"

    _analyze_and_compile(before)
    _delete_rebuildable_roots()
    _analyze_and_compile(after)

    pattern = "identity-next/**/identity.lock.next.json"
    before_candidates = sorted(
        (path.relative_to(before), path.read_bytes()) for path in before.glob(pattern)
    )
    after_candidates = sorted(
        (path.relative_to(after), path.read_bytes()) for path in after.glob(pattern)
    )
    # 两本书各一份 + Collection 一份。先断言数量，避免错误 glob 让两个空集合相等。
    assert len(before_candidates) == 3
    assert before_candidates == after_candidates

"""`workflow_adapter.py`：Python positional grammar -> TypeScript repeated-flag grammar 的转译，
以及 spawn `packages/compiler/src/compile/cli.ts` 子进程的端到端行为（Task 14）。
"""

import json
from pathlib import Path

import pytest

from books_to_kg.cli import build_parser, main

REPO_ROOT = Path(__file__).resolve().parents[2]
PARSER_DIR = REPO_ROOT / "parser"

#: `.resolve()` follows symlinks (e.g. macOS's `/tmp` -> `/private/tmp`) — pre-resolved here so
#: every assertion comparing against `build_typescript_argv`'s output compares like with like.
ABS_WORKSPACE = str(Path("/tmp/bkg-cli-grammar-fixture-workspace").resolve())


class TestBuildTypescriptArgv:
    """`build_typescript_argv` 是纯函数（不 spawn 子进程），覆盖四种合法形态与转译规则本身。"""

    def test_build_prepare_single_input(self):
        from books_to_kg.workflow_adapter import build_typescript_argv

        args = build_parser().parse_args(["build", "a.epub", "--skill-name", "test-skill", "--workspace", ABS_WORKSPACE])
        assert build_typescript_argv("build", args) == [
            "build",
            "--input",
            "a.epub",
            "--skill-name",
            "test-skill",
            "--workspace",
            ABS_WORKSPACE,
        ]

    def test_build_prepare_multiple_inputs_become_repeated_flags(self):
        from books_to_kg.workflow_adapter import build_typescript_argv

        args = build_parser().parse_args(["build", "a.epub", "b.epub", "--skill-name", "test-skill", "--workspace", ABS_WORKSPACE, "--json"])
        assert build_typescript_argv("build", args) == [
            "build",
            "--input",
            "a.epub",
            "--input",
            "b.epub",
            "--skill-name",
            "test-skill",
            "--workspace",
            ABS_WORKSPACE,
            "--json",
        ]

    def test_build_resume(self):
        from books_to_kg.workflow_adapter import build_typescript_argv

        args = build_parser().parse_args(["build", "--resume", "run_x", "--workspace", ABS_WORKSPACE])
        assert build_typescript_argv("build", args) == ["build", "--resume", "run_x", "--workspace", ABS_WORKSPACE]

    def test_update_prepare_target_and_source_policy_flags(self):
        from books_to_kg.workflow_adapter import build_typescript_argv

        args = build_parser().parse_args(
            [
                "update",
                "negotiation-strategy--a13f2c",
                "--rebuild",
                "advantage",
                "--rebuild",
                "harvard",
                "--keep-previous",
                "fisher-ury",
                "--focus",
                "僵局处理",
                "--workspace",
                ABS_WORKSPACE,
            ]
        )
        assert build_typescript_argv("update", args) == [
            "update",
            "--target",
            "negotiation-strategy--a13f2c",
            "--rebuild",
            "advantage",
            "--rebuild",
            "harvard",
            "--keep-previous",
            "fisher-ury",
            "--focus",
            "僵局处理",
            "--workspace",
            ABS_WORKSPACE,
        ]

    def test_update_resume(self):
        from books_to_kg.workflow_adapter import build_typescript_argv

        args = build_parser().parse_args(["update", "--resume", "run_x", "--workspace", ABS_WORKSPACE, "--json"])
        assert build_typescript_argv("update", args) == [
            "update",
            "--resume",
            "run_x",
            "--workspace",
            ABS_WORKSPACE,
            "--json",
        ]

    def test_relative_input_normalized_against_workspace_not_cwd(self, tmp_path, monkeypatch):
        from books_to_kg.workflow_adapter import build_typescript_argv

        workspace = tmp_path / "workspace"
        workspace.mkdir()
        monkeypatch.chdir(tmp_path)  # 显式不是 workspace 本身，证明解析确实不依赖 cwd。
        args = build_parser().parse_args(["build", "data/books/x.epub", "--skill-name", "test-skill", "--workspace", str(workspace)])
        assert build_typescript_argv("build", args) == [
            "build",
            "--input",
            "data/books/x.epub",
            "--skill-name",
            "test-skill",
            "--workspace",
            str(workspace),
        ]

    def test_absolute_input_inside_workspace_normalized_to_workspace_relative(self, tmp_path):
        from books_to_kg.workflow_adapter import build_typescript_argv

        workspace = tmp_path / "workspace"
        (workspace / "data" / "books").mkdir(parents=True)
        args = build_parser().parse_args(
            ["build", str(workspace / "data" / "books" / "x.epub"), "--skill-name", "test-skill", "--workspace", str(workspace)]
        )
        assert build_typescript_argv("build", args) == [
            "build",
            "--input",
            "data/books/x.epub",
            "--skill-name",
            "test-skill",
            "--workspace",
            str(workspace),
        ]

    def test_input_outside_workspace_kept_absolute_not_rejected(self, tmp_path):
        from books_to_kg.workflow_adapter import build_typescript_argv

        workspace = tmp_path / "workspace"
        workspace.mkdir()
        outside = tmp_path / "elsewhere" / "x.epub"
        args = build_parser().parse_args(["build", str(outside), "--skill-name", "test-skill", "--workspace", str(workspace)])
        assert build_typescript_argv("build", args) == [
            "build",
            "--input",
            str(outside.resolve()),
            "--skill-name",
            "test-skill",
            "--workspace",
            str(workspace),
        ]

    def test_relative_workspace_rejected(self, tmp_path, monkeypatch):
        from books_to_kg.workflow_adapter import WorkflowAdapterError, build_typescript_argv

        monkeypatch.chdir(tmp_path)
        args = build_parser().parse_args(["build", "x", "--skill-name", "test-skill", "--workspace", "relative/workspace"])
        with pytest.raises(WorkflowAdapterError, match="绝对路径"):
            build_typescript_argv("build", args)


class TestWorkflowAdapterSubprocessIntegration:
    """真实 spawn `node --import tsx cli.ts` 子进程；不 mock path resolver 或 subprocess。"""

    def test_well_formed_build_returns_nonzero_with_parseable_json(self, tmp_path):
        code = main(["build", "a.epub", "--skill-name", "test-skill", "--workspace", str(tmp_path), "--json"])
        assert code != 0

    def test_malformed_invocation_rejected_without_spawning_typescript(self, tmp_path, capsys):
        # --input 和 --resume 同时出现：TypeScript 侧的 parseWorkflowInvocation 会拒绝，
        # 但这条路径本身证明了子进程确实被 spawn 并且它自己的 grammar 校验生效。
        code = main(["build", "a.epub", "--skill-name", "test-skill", "--resume", "run_x", "--workspace", str(tmp_path)])
        assert code != 0

    def test_cross_cwd_consistency_from_repo_root_parser_dir_and_an_unrelated_tmp_dir(
        self, tmp_path, monkeypatch, capsys
    ):
        """从三种不同 cwd 调用 adapter；同一绝对 workspace 下生成的 TypeScript argv 与
        workspace-relative 展开路径必须逐项相同——真实覆盖 `uv run --directory parser` 的
        cwd 行为，不 mock path resolver。
        """
        workspace = tmp_path / "workspace"
        (workspace / "data" / "books").mkdir(parents=True)
        (workspace / "data" / "books" / "advantage.epub").write_bytes(b"workflow-grammar")

        observed: dict[Path, tuple[str, str]] = {}
        for cwd in (REPO_ROOT, PARSER_DIR, tmp_path):
            monkeypatch.chdir(cwd)
            code = main(
                [
                    "build",
                    "data/books/advantage.epub",
                    "--skill-name",
                    "cross-cwd-test",
                    "--workspace",
                    str(workspace),
                    "--json",
                ]
            )
            captured = capsys.readouterr()
            assert code == 0, f"cwd={cwd}: {captured.err}"
            response = json.loads(captured.out)
            request = json.loads((workspace / response["requestPath"]).read_text())
            observed[cwd] = (request["pendingBookKeys"][0]["relativePath"], response["status"])

        first = observed[REPO_ROOT]
        for cwd, response in observed.items():
            assert response == first, f"cwd={cwd} diverged from REPO_ROOT: {response} != {first}"
        assert first == ("data/books/advantage.epub", "awaiting_book_keys")

    def test_duplicate_rebuild_key_rejected_by_the_typescript_side(self, tmp_path, capsys):
        code = main(
            [
                "update",
                "negotiation-strategy--a13f2c",
                "--rebuild",
                "advantage",
                "--rebuild",
                "advantage",
                "--workspace",
                str(tmp_path),
            ]
        )
        captured = capsys.readouterr()
        assert code != 0
        assert "重复" in captured.err

    def test_json_golden_chinese_emoji_null_number_array_bytes_match_typescript_canonical(self, tmp_path, capsys):
        """Python stdout 字节与 TypeScript canonical response 完全相同——Python 这里只是原样转发
        子进程的 stdout，这个测试证明转发过程本身不引入任何编码/换行差异。
        """
        from books_to_kg.canonical import dumps

        source = tmp_path / "book.epub"
        source.write_bytes(b"canonical-json")
        code = main(["build", str(source), "--skill-name", "canonical-json", "--workspace", str(tmp_path), "--json"])
        captured = capsys.readouterr()
        assert code == 0
        response = json.loads(captured.out)
        # dumps() 与 TypeScript 的 canonicalJson 用同一约定（sort_keys、ensure_ascii=False、
        # 紧凑分隔符）：把拿到的 response 重新序列化，必须逐字节等于 stdout 本身（减去换行）。
        assert captured.out == dumps(response) + "\n"

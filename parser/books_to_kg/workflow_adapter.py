"""P0-F `build`/`update` 适配层：把 Python 的 positional grammar 转成 TypeScript
`packages/compiler/src/compile/cli.ts` 的 repeated-flag grammar，spawn 该 CLI 作为子进程，并原样
转发它的 stdout/stderr/exit code。

这一层刻意保持"薄"：真正的 grammar 校验（prepare/resume 互斥、未知 flag 等）只在 TypeScript 侧
的 `parseWorkflowInvocation` 里做一次；这里只做 Python 自己独有的两件事——把相对 `<INPUT>` 规范化
成 workspace-relative 表达式（不依赖调用进程的 cwd），以及要求 `--workspace` 是绝对路径。
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

#: parser/books_to_kg/workflow_adapter.py -> parents[0]=books_to_kg, [1]=parser, [2]=repo root。
REPO_ROOT = Path(__file__).resolve().parents[2]
CLI_TS_PATH = REPO_ROOT / "packages" / "compiler" / "src" / "compile" / "cli.ts"


class WorkflowAdapterError(RuntimeError):
    """适配层自身在转译/校验阶段发现的问题——尚未 spawn TypeScript 子进程。"""


def normalize_input_expression(expression: str, workspace_root: Path) -> str:
    """把一个 `<INPUT>`（目录、文件或 glob）规范化成相对 `workspace_root` 的表达式。

    与 `input_scanner.py::_expand_expression` 同一约定：只做字符串/路径层面的规范化，不在这里
    展开成具体文件列表——glob 的 `*` 会被当作字面路径 segment 原样保留，交给下游真正展开。
    """
    raw = Path(expression)
    absolute = (raw if raw.is_absolute() else workspace_root / raw).resolve()
    try:
        return str(absolute.relative_to(workspace_root))
    except ValueError:
        # 落在 workspace 之外：保留绝对路径，下游按空匹配处理（不是这一层的职责去拒绝它）。
        return str(absolute)


def build_typescript_argv(operation: str, args: argparse.Namespace) -> list[str]:
    """把已解析的 argparse Namespace 转成 TypeScript CLI 的 argv 数组（不含 node/tsx/cli 路径）。

    只做两件 Python 独有的事：校验 `--workspace` 绝对且存在，以及规范化相对 `<INPUT>`；
    prepare/resume 互斥、`--target` 缺失等留给 TypeScript 侧的 parseWorkflowInvocation 统一拒绝，
    避免同一条规则在两种语言里各写一份、逐渐漂移。
    """
    if args.workspace is None:
        raise WorkflowAdapterError("--workspace 是必需参数")
    workspace_arg = Path(args.workspace)
    if not workspace_arg.is_absolute():
        raise WorkflowAdapterError(f"--workspace 必须是绝对路径，当前是 {workspace_arg}")
    workspace_root = workspace_arg.resolve()

    argv: list[str] = [operation]
    if args.resume is not None:
        argv += ["--resume", args.resume]
    else:
        if operation == "update" and args.target is not None:
            argv += ["--target", args.target]
        for expression in args.inputs:
            argv += ["--input", normalize_input_expression(expression, workspace_root)]
        if operation == "build" and args.skill_name is not None:
            argv += ["--skill-name", args.skill_name]
        if operation == "build" and args.candidate_seed is not None:
            candidate_seed = Path(args.candidate_seed)
            if not candidate_seed.is_absolute():
                raise WorkflowAdapterError(
                    f"--candidate-seed 必须是绝对路径，当前是 {candidate_seed}"
                )
            argv += ["--candidate-seed", str(candidate_seed.resolve())]
        if operation == "build" and getattr(args, "focus", None) is not None:
            argv += ["--focus", args.focus]
        if operation == "update":
            for book_key in args.rebuild:
                argv += ["--rebuild", book_key]
            for book_key in args.keep_previous:
                argv += ["--keep-previous", book_key]
            if args.focus is not None:
                argv += ["--focus", args.focus]
            if getattr(args, "recurate_guides", False):
                argv.append("--recurate-guides")
            if getattr(args, "recurate", False):
                argv.append("--recurate")
    argv += ["--workspace", str(workspace_root)]
    if args.json:
        argv.append("--json")
    return argv


def run_workflow_command(operation: str, args: argparse.Namespace) -> int:
    """构造 TypeScript argv 并 spawn 子进程：`cwd` 固定为代码仓库根（不是 Parser cwd，也不是数据
    workspace），全程使用 argument array（不经过 shell），原样转发 stdout/stderr/exit code。
    """
    try:
        typescript_argv = build_typescript_argv(operation, args)
    except WorkflowAdapterError as error:
        print(str(error), file=sys.stderr)
        return 1

    result = subprocess.run(
        ["node", "--import", "tsx", str(CLI_TS_PATH), *typescript_argv],
        cwd=str(REPO_ROOT),
        capture_output=True,
    )
    sys.stdout.buffer.write(result.stdout)
    sys.stderr.buffer.write(result.stderr)
    return result.returncode

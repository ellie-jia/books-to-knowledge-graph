"""books-to-knowledge-graph 命令行入口。

P0-A 只建立命令表面与参数合同；真实解析能力在 P0-B、本地来源解析在 P0-D1 落地。
命令桩显式抛错，不返回看似成功的空结果——静默成功比失败更难排查。
"""

from __future__ import annotations

import argparse
import sys


class NotImplementedInPhase(RuntimeError):
    """当前阶段尚未实现的能力。"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="books-to-knowledge-graph")
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze", help="入库资格预检，只生成 Book Package 与解析报告")
    analyze.add_argument("inputs", nargs="+", help="目录、文件或 glob")

    build = sub.add_parser("build", help="完整生成 Collection")
    build.add_argument("inputs", nargs="+", help="目录、文件或 glob")

    update = sub.add_parser("update", help="更新已有 Collection")
    update.add_argument("target", help="Collection UUID 或 route key")
    update.add_argument("inputs", nargs="*", help="可省略；省略时使用已记录的 sourceInputs")

    resolve = sub.add_parser("resolve", help="从当前 workspace 的本地来源解析 sourceKey")
    resolve.add_argument("--collection", required=True, help="不可变 Collection UUID")
    resolve.add_argument("--source", required=True, help="<bookKey/sourceLabel>")
    resolve.add_argument("--context", choices=["span", "chapter"], default="span")

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv if argv is not None else sys.argv[1:])
    phase = "P0-D1" if args.command == "resolve" else "P0-B"
    raise NotImplementedInPhase(
        f"`{args.command}` 将在 {phase} 实现。"
        " P0-A 只建立命令合同。"
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())

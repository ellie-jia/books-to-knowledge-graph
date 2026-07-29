"""books-to-knowledge-graph 命令行入口。

P0-B 落地 `analyze`；`build` / `update` 在 P0-C 起接线，`resolve` 在 P0-D1。
未实现的命令显式抛错，不返回看似成功的空结果。
"""

from __future__ import annotations

import argparse
import glob
import re
import sys
import time
from pathlib import Path

from books_to_kg.canonical import dumps_file
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import EligibilityVerdict, evaluate_eligibility
from books_to_kg.package_writer import (
    anchors_payload,
    chapters_payload,
    paragraphs_payload,
    write_book_package,
)
from books_to_kg.pipeline import file_sha256, parse_epub, with_verdict
from books_to_kg.report import build_report, write_report

class NotImplementedInPhase(RuntimeError):
    """当前阶段尚未实现的能力。"""


def derive_book_key(filename: str, source_sha256: str) -> str:
    """从文件名推导临时 bookKey。

    语义 bookKey 由 P0-C 的 Agent 在创建 Collection 时指定；这里只保证
    可用、稳定且文件系统安全。中文文件名 slug 化后为空，回退到内容 hash。
    """
    stem = Path(filename).stem
    slug = re.sub(r"[^a-z0-9]+", "-", stem.lower()).strip("-")
    if slug:
        return slug
    digest = source_sha256.removeprefix("sha256:")
    return f"book-{digest[:8]}"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="books-to-knowledge-graph")
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze", help="入库资格预检，只生成 Book Package 与解析报告")
    analyze.add_argument("inputs", nargs="+", help="目录、文件或 glob")
    analyze.add_argument("--out", default="compiled", help="Book Package 输出根目录")
    analyze.add_argument("--book-key", help="指定 bookKey；只在单文件输入时可用")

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


BOOK_KEY_PATTERN = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")

#: 只有 ready 才产出的核心文件。不合格时必须清除上一次留下的同名产物。
CORE_PACKAGE_FILES = (
    "manifest.json",
    "chapters.json",
    "paragraphs.jsonl",
    "anchors.json",
    "full-text.md",
)


def _resolve_inputs(patterns: list[str]) -> list[Path]:
    found: list[Path] = []
    for pattern in patterns:
        path = Path(pattern)
        if path.is_dir():
            found.extend(sorted(path.rglob("*.epub")))
        elif path.exists():
            found.append(path)
        else:
            # Path.glob() 不支持绝对模式；glob.glob() 同时覆盖绝对/相对模式，
            # 也允许 fish 用户用引号传入未被 shell 预展开的 glob。
            found.extend(Path(match) for match in sorted(glob.glob(pattern, recursive=True)))

    # 按解析后的绝对路径去重：同一文件可能被目录与显式路径同时命中
    unique: dict[Path, Path] = {}
    for path in found:
        if path.suffix.lower() == ".epub":
            unique.setdefault(path.resolve(), path)
    return [unique[key] for key in sorted(unique)]


def _safe_package_dir(out_root: Path, book_key: str) -> Path:
    """校验 bookKey 形态并确认输出路径没有逃出 out_root。"""
    if not BOOK_KEY_PATTERN.fullmatch(book_key):
        raise SystemExit(
            f"非法 bookKey：{book_key!r}。必须匹配 {BOOK_KEY_PATTERN.pattern}"
        )
    root = out_root.resolve()
    target = (root / "books" / book_key).resolve()
    if not target.is_relative_to(root):
        raise SystemExit(f"bookKey {book_key!r} 会写到输出目录之外：{target}")
    return target


def _core_snapshot(result) -> dict[str, str]:
    """核心三文件的内存快照，用于逐字节比较，不落盘。"""
    return {
        "chapters.json": dumps_file(chapters_payload(result)),
        "anchors.json": dumps_file(anchors_payload(result)),
        "paragraphs.jsonl": paragraphs_payload(result),
    }


def _analyze(args: argparse.Namespace) -> int:
    sources = _resolve_inputs(args.inputs)
    if not sources:
        raise SystemExit("没有找到任何 .epub 输入。V1 只支持 EPUB。")
    if args.book_key is not None and len(sources) > 1:
        raise SystemExit("--book-key 只能用于单个输入文件。")

    out_root = Path(args.out)
    exit_code = 0
    assigned: dict[str, Path] = {}
    prepared: list[tuple[Path, str, Path]] = []

    # 整批输入必须先完成 key 推导、冲突检查和输出路径校验。否则第二本书
    # 触发冲突时，第一本书已经落盘，会留下看似成功的半批产物。
    for source in sources:
        # `args.book_key or ...` 会把显式传入的空字符串当成"未提供"，
        # 静默回退到派生 key——那样 `--book-key ""` 就悄悄绕过了非法 key 校验。
        book_key = (
            args.book_key
            if args.book_key is not None
            else derive_book_key(source.name, file_sha256(source))
        )

        # 不同目录下的同名 EPUB 会推出同一个 key；静默覆盖会毁掉先解析的那本
        if book_key in assigned:
            raise SystemExit(
                f"bookKey 冲突：{book_key!r} 同时来自\n  {assigned[book_key]}\n  {source}\n"
                f"请用 --book-key 逐个指定。"
            )
        assigned[book_key] = source
        package_dir = _safe_package_dir(out_root, book_key)
        prepared.append((source, book_key, package_dir))

    for source, book_key, package_dir in prepared:
        started = time.perf_counter()
        result = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
        verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)

        # 逐字节复跑在内存中比较，避免先写坏产物再判断
        identical: bool | None = None
        if verdict.status != "unsupported":
            rerun = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
            identical = _core_snapshot(result) == _core_snapshot(rerun)
            if not identical:
                # Gate 0 的硬条件；不确定的解析结果不允许标 ready
                verdict = EligibilityVerdict(
                    status="degraded",
                    reason="nondeterministic_parse",
                    failures=verdict.failures + ("重复解析产出不一致，核心文件不可复现。",),
                )

        result = with_verdict(result, verdict.status, verdict.reason)

        # 只有 ready 才产出可供下游使用的 Book Package。
        # unsupported / degraded 只写报告——空章节或空 anchors 会违反 Book Package Schema，
        # 写出去等于给下游一个看似可用实则非法的产物。
        if verdict.status == "ready":
            write_book_package(package_dir, result)
        else:
            # 上一次可能是 ready 并留下了核心文件；本次不合格就必须清掉，
            # 否则下游会继续读到已经不成立的来源。
            for name in CORE_PACKAGE_FILES:
                (package_dir / name).unlink(missing_ok=True)
            exit_code = 1

        write_report(
            package_dir,
            build_report(
                result,
                verdict,
                source_path=source,
                duration_seconds=time.perf_counter() - started,
                byte_identical_rerun=identical,
            ),
        )
        print(
            f"{book_key}: {verdict.status}"
            f" · {len(result.chapters)} 章 · {len(result.anchors)} 段"
            f" · byte-identical={identical}"
        )
        for failure in verdict.failures:
            print(f"  - {failure}")
    return exit_code


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv if argv is not None else sys.argv[1:])
    if args.command == "analyze":
        return _analyze(args)
    phase = "P0-D1" if args.command == "resolve" else "P0-C"
    raise NotImplementedInPhase(f"`{args.command}` 将在 {phase} 实现。")


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())

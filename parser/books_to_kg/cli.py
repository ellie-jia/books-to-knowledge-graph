"""books-to-knowledge-graph 命令行入口。

`analyze`/`resolve` 在 Python 内执行；`build`/`update` 通过 workflow adapter 把位置参数转换为
TypeScript Compiler 的严格 flags，并原样转发结构化 workflow-run 状态。调用方只依据 JSON
中的 status/nextAction/requestPath 推进或恢复，不解析人类可读摘要。
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path

from books_to_kg.book_write_lock import BookLockContentionError, book_write_lock, workspace_activation_lock
from books_to_kg.canonical import dumps, dumps_file
from books_to_kg.capabilities import build_capabilities_report
from books_to_kg.config import DEFAULT_PARSER_CONFIG, default_parser_config_for_format, parser_fingerprint
from books_to_kg.curation.book_package import BookPackageReadError
from books_to_kg.curation.commands import LockInternalError, run_lock_internal
from books_to_kg.curation.source_hints import SourceHintError
from books_to_kg.eligibility import EligibilityVerdict, evaluate_eligibility
from books_to_kg.formats.registry import source_format_for_extension
from books_to_kg.input_scanner import scan_inputs
from books_to_kg.package_writer import (
    anchors_payload,
    chapters_payload,
    package_id,
    paragraphs_payload,
    write_book_package,
)
from books_to_kg.pipeline import file_sha256, parse_source, with_verdict
from books_to_kg.report import build_report, build_scan_report, write_report, write_scan_report
from books_to_kg.resolve_local import (
    LocalSourceError,
    LocalSourceStatus,
    find_project_root,
    resolve_local_source,
)
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG, resolver_fingerprint
from books_to_kg.resolver.lock import LockError
from books_to_kg.workflow_adapter import run_workflow_command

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
    analyze.add_argument(
        "--workspace",
        help=(
            "工作区绝对路径；省略时按旧行为从 --out 的父目录派生（--out 必须命名为 compiled）。"
            "提供后，相对 inputs 以它为基准解析，--out 可以指向候选根（如 "
            ".work/collections/<runId>/compiled），但仍必须落在该 workspace 内部。"
        ),
    )

    # 四种互斥形态（规格 §8.1）：
    #   build  <INPUT> [<INPUT> ...] --workspace <ABS> [--json]
    #   build  --resume <RUN_ID>     --workspace <ABS> [--json]
    #   update <TARGET> [<INPUT> ...] [--rebuild <BOOK_KEY> ...] --workspace <ABS> [--json]
    #   update --resume <RUN_ID>      --workspace <ABS> [--json]
    # `inputs`/`target` 都改成可省略（配合 --resume 使用）；真正的 prepare/resume 互斥校验、
    # --target 缺失等统一由 TypeScript 侧的 parseWorkflowInvocation 拒绝，这里不重复一份。
    build = sub.add_parser("build", help="完整生成 Collection")
    build.add_argument("inputs", nargs="*", help="目录、文件或 glob；与 --resume 互斥，二者必须恰好提供一个")
    build.add_argument("--skill-name", help="首次 build 必填的 kebab-case Skill 名称")
    build.add_argument("--candidate-seed", help="可选的 semantic YAML seed 绝对路径")
    build.add_argument("--focus", help="可选的 Collection 学习重点；只影响跨书综合，不改变单书基线")
    build.add_argument("--resume", metavar="RUN_ID", help="恢复既有 build run；与位置 inputs 互斥")
    build.add_argument("--workspace", required=True, help="工作区绝对路径")
    build.add_argument("--json", action="store_true", help="stdout 输出 canonical workflow response JSON")

    update = sub.add_parser("update", help="更新已有 Collection")
    update.add_argument("target", nargs="?", help="Collection UUID 或 route key；与 --resume 互斥")
    update.add_argument("inputs", nargs="*", help="可省略；省略时使用已记录的 sourceInputs")
    update.add_argument(
        "--rebuild",
        metavar="BOOK_KEY",
        action="append",
        default=[],
        help="强制重新解析实际未变化的来源；可重复；只允许 update 的 prepare 形态",
    )
    update.add_argument("--focus", help="可选的 Collection 学习重点；只影响跨书综合，不改变单书基线")
    update.add_argument(
        "--keep-previous",
        metavar="BOOK_KEY",
        action="append",
        default=[],
        help="源文件 hash 已变化时明确继续使用上一版 package/knowledge；可重复；不会把新文件视为旧文件",
    )
    update.add_argument("--resume", metavar="RUN_ID", help="恢复既有 update run；与 target/inputs/--rebuild 互斥")
    update.add_argument("--workspace", required=True, help="工作区绝对路径")
    update.add_argument("--json", action="store_true", help="stdout 输出 canonical workflow response JSON")
    update.add_argument(
        "--recurate-guides",
        action="store_true",
        help="仅更新正式 Collection 视图导读；当前版本只完成参数转发",
    )
    update.add_argument("--recurate", action="store_true", help="在来源未变化时请求语义 recuration")

    resolve = sub.add_parser("resolve", help="从当前 workspace 的本地来源解析 sourceKey")
    resolve.add_argument("--collection", required=True, help="不可变 Collection UUID")
    resolve.add_argument("--source", required=True, help="<bookKey/sourceLabel>")
    resolve.add_argument("--context", choices=["span", "chapter"], default="span")

    sub.add_parser(
        "resolver-fingerprint",
        help="打印当前 Anchor Resolver 的确定性 fingerprint（不含时间戳或本地路径）",
    )
    sub.add_parser(
        "parser-fingerprint",
        help="打印当前 Parser 默认配置与实现的确定性 fingerprint",
    )

    capabilities = sub.add_parser(
        "parser-capabilities",
        help="打印每个已知 source format 的解析能力：available、完整 descriptor、blocked reason",
    )
    capabilities.add_argument(
        "--json", action="store_true", required=True, help="必需；当前唯一支持的输出形态"
    )

    lock_broker = sub.add_parser("hold-book-lock", help=argparse.SUPPRESS)
    lock_broker.add_argument("--workspace", required=True)
    lock_broker.add_argument("--book-key", required=True)
    lock_broker.add_argument("--operation", required=True)
    lock_broker.add_argument(
        "--language",
        choices=["typescript", "python"],
        default="typescript",
    )

    workspace_activation_lock_broker = sub.add_parser("hold-activation-lock", help=argparse.SUPPRESS)
    workspace_activation_lock_broker.add_argument("--workspace", required=True)
    workspace_activation_lock_broker.add_argument("--mode", choices=["shared", "exclusive"], required=True)
    workspace_activation_lock_broker.add_argument("--operation", required=True)
    workspace_activation_lock_broker.add_argument(
        "--language",
        choices=["typescript", "python"],
        default="typescript",
    )

    curate = sub.add_parser("curate", help="P0-C 内部 curation 工作命令，供 TypeScript 编排层调用")
    curate_sub = curate.add_subparsers(dest="curate_command", required=True)

    lock_internal = curate_sub.add_parser(
        "lock-internal",
        help="内部命令：从 stdin 读取已校验的 source manifest，输出候选 anchors lock 到 stdout",
    )
    lock_internal.add_argument("--book-key", required=True)
    lock_internal.add_argument("--compiled-root", required=True, help="compiled/ 根目录")
    lock_internal.add_argument(
        "--previous-lock",
        help="上一版 anchors.lock.json 路径；缺省或文件不存在时执行 create_lock，否则 migrate_lock",
    )
    lock_internal.add_argument(
        "--confirm",
        action="append",
        default=[],
        help="显式确认迁移结果的 source label（只能确认上一轮处于隔离状态的 label），可重复传入",
    )
    lock_internal.add_argument(
        "--source-manifest-stdin",
        action="store_true",
        help="显式声明本次调用从 stdin 读取 source manifest（必须传入，避免误挂起等待交互输入）",
    )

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


def _resolve_analyze_roots(args: argparse.Namespace) -> tuple[Path, Path]:
    """算出 `(workspace_root, out_root)`，两者都已解析为绝对路径。

    省略 `--workspace` 时是旧行为：写锁固定挂在工作区的 `.work/locks/books/`，工作区
    从 `--out` 的父目录派生——这条派生规则是 analyze 与 lock-book 共用同一把锁的前提，
    一旦调用者传入一个目录名不叫 compiled 的 `--out`，派生出的工作区就会跟 TypeScript
    那边 `--workspace` 实际指向的目录对不上，两个进程各自算出不同的锁路径，逐书排他锁
    形同虚设。因此这个分支强制要求 `--out` 必须恰好是 `<workspace>/compiled`。

    显式提供 `--workspace` 时，它才是权威锁工作区，`--out` 只需要安全落在其内部——
    workflow 可以把候选 Book Package 写到 `.work/collections/<runId>/compiled`，同时仍与
    最终发布共用同一把 workspace kernel lock。
    """
    if args.workspace is not None:
        workspace_arg = Path(args.workspace)
        if not workspace_arg.is_absolute():
            raise SystemExit(f"--workspace 必须是绝对路径，当前是 {workspace_arg}")
        workspace_root = workspace_arg.resolve()
        out_root = Path(args.out)
        out_root = out_root if out_root.is_absolute() else workspace_root / out_root
        out_root = out_root.resolve()
        if not out_root.is_relative_to(workspace_root):
            raise SystemExit(f"--out 必须位于 --workspace 内部：{out_root}")
        return workspace_root, out_root

    out_root = Path(args.out)
    if out_root.resolve().name != "compiled":
        raise SystemExit(
            f"--out 必须指向 <workspace>/compiled（目录名固定为 compiled），"
            f"当前是 {out_root.resolve()}"
        )
    return out_root.resolve().parent, out_root.resolve()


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
    workspace_root, out_root = _resolve_analyze_roots(args)

    # 省略 --workspace 时保留历史行为：相对 inputs 仍按调用进程的 cwd 解析（例如
    # `uv run --directory parser` 会把 cwd 切到 parser/），只有报告坐标系统一到
    # workspace_root。显式提供 --workspace 时两者相同，输入解析变成 cwd 无关。
    expression_base = None if args.workspace is not None else Path.cwd()
    scan = scan_inputs(args.inputs, workspace=workspace_root, expression_base=expression_base)
    sources = [
        workspace_root / entry.relative_path
        for entry in scan.files
        if entry.status == "eligible_candidate"
    ]
    if not sources:
        raise SystemExit("没有找到任何受支持格式的输入（epub/pdf/docx/html/text family）。")
    if args.book_key is not None and len(sources) > 1:
        raise SystemExit("--book-key 只能用于单个输入文件。")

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

    # 只有整批 key 推导和冲突检查全部通过才落盘：批次预检失败时 out_root 必须
    # 保持不存在，不能留下第一本书的部分产物或一份汇总报告误导下游。
    write_scan_report(out_root, build_scan_report(scan))
    if scan.files and any(entry.status == "unsupported_format" for entry in scan.files):
        print(
            "发现不支持的格式（只报告，不阻断已合格书籍）："
            + ", ".join(
                entry.relative_path for entry in scan.files if entry.status == "unsupported_format"
            )
        )

    for source, book_key, package_dir in prepared:
        started = time.perf_counter()
        # eligible_candidate 状态由 ELIGIBLE_FORMATS 保证：source.suffix 必然能映射到一个已
        # 注册的 source_format，不需要在这里再处理"映射不到"的分支。
        source_format = source_format_for_extension(source.suffix)
        config = default_parser_config_for_format(source_format)
        result = parse_source(source, book_key=book_key, config=config, source_format=source_format)
        verdict = evaluate_eligibility(result, config)

        # 逐字节复跑在内存中比较，避免先写坏产物再判断
        identical: bool | None = None
        if verdict.status != "unsupported":
            rerun = parse_source(source, book_key=book_key, config=config, source_format=source_format)
            identical = _core_snapshot(result) == _core_snapshot(rerun)
            if not identical:
                # Gate 0 的硬条件；不确定的解析结果不允许标 ready
                verdict = EligibilityVerdict(
                    status="degraded",
                    reason="nondeterministic_parse",
                    failures=verdict.failures + ("重复解析产出不一致，核心文件不可复现。",),
                )

        result = with_verdict(result, verdict.status, verdict.reason)

        # 生产写入与 TypeScript `lock-book` 共用同一把逐书排他锁（协议见
        # book_write_lock.py），避免 analyze 重新生成 Book Package 的同时
        # lock-book 正在读取它，读到跨文件不一致的半成品。
        with book_write_lock(workspace_root, book_key, operation="analyze"):
            # 只有 ready 才产出可供下游使用的 Book Package。
            # unsupported / degraded 只写报告——空章节或空 anchors 会违反 Book Package Schema，
            # 写出去等于给下游一个看似可用实则非法的产物。
            if verdict.status == "ready":
                write_book_package(package_dir, result)
                resolved_package_id = package_id(result.source_sha256, result.parser_fingerprint)
                resolved_package_root = str(package_dir.relative_to(workspace_root))
            else:
                # 上一次可能是 ready 并留下了核心文件；本次不合格就必须清掉，
                # 否则下游会继续读到已经不成立的来源。
                for name in CORE_PACKAGE_FILES:
                    (package_dir / name).unlink(missing_ok=True)
                exit_code = 1
                resolved_package_id = None
                resolved_package_root = None

            write_report(
                package_dir,
                build_report(
                    result,
                    verdict,
                    source_path=source,
                    duration_seconds=time.perf_counter() - started,
                    byte_identical_rerun=identical,
                    package_id=resolved_package_id,
                    package_root=resolved_package_root,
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


def _resolver_fingerprint(_args: argparse.Namespace) -> int:
    print(dumps({"anchorResolverFingerprint": resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)}))
    return 0


#: 降级状态各自的 exit code（规格 §6.10）。READY 与其它两种状态的编号刻意不连续，
#: 调用脚本可以直接用退出码分支，不必再解析 stdout。
_RESOLVE_EXIT_CODES = {
    LocalSourceStatus.READY: 0,
    LocalSourceStatus.UNAVAILABLE: 3,
    LocalSourceStatus.MISMATCH: 4,
}
#: 结构错误（LocalSourceError）与降级严格分开：降级是"这台机器没有本地原文"，
#: 结构错误是"产物或策展本身有问题"。两者的 exit code 不能撞在一起，否则调用方
#: 没法区分该不该继续在别的机器上重试。
_RESOLVE_STRUCTURAL_ERROR_EXIT_CODE = 2
#: 激活事务正在进行（exclusive activation lock 被占用）。这是"稍后重试"的瞬时状态，
#: 既不是降级也不是结构错误，因此不能复用上面任何一个 exit code。
_RESOLVE_PUBLICATION_IN_PROGRESS_EXIT_CODE = 5


def _resolve(args: argparse.Namespace) -> int:
    root = find_project_root(Path.cwd())
    if root is None:
        sys.stderr.write(
            "无法发现项目：从当前目录向上未找到 books-to-knowledge-graph 项目根。\n"
            "请在项目目录（或其子目录）内运行。\n"
        )
        return _RESOLVE_EXIT_CODES[LocalSourceStatus.UNAVAILABLE]

    try:
        result = resolve_local_source(
            root, collection_id=args.collection, source=args.source, context=args.context
        )
    except LocalSourceError as error:
        sys.stderr.write(f"{error}\n")
        return _RESOLVE_STRUCTURAL_ERROR_EXIT_CODE
    except BookLockContentionError as error:
        sys.stderr.write(f"激活事务正在进行，请稍后重试：{error}\n")
        return _RESOLVE_PUBLICATION_IN_PROGRESS_EXIT_CODE

    if result.status is not LocalSourceStatus.READY:
        sys.stderr.write(f"本地来源不可用（{result.status.value}）：{args.source}\n")
        return _RESOLVE_EXIT_CODES[result.status]

    if result.chapter_title:
        print(f"# {result.chapter_title}\n")
    for paragraph in result.paragraphs:
        print(paragraph)
        print()
    return 0


def _hold_book_lock(args: argparse.Namespace) -> int:
    """Hold the kernel lock until the TypeScript parent's stdin closes."""

    if not BOOK_KEY_PATTERN.fullmatch(args.book_key):
        sys.stderr.write(f"非法 bookKey：{args.book_key!r}\n")
        return 2
    try:
        with book_write_lock(
            Path(args.workspace),
            args.book_key,
            operation=args.operation,
            language=args.language,
        ):
            print(dumps({"status": "locked"}), flush=True)
            sys.stdin.buffer.read()
    except BookLockContentionError as error:
        sys.stderr.write(f"{error}\n")
        return 3
    return 0


def _hold_workspace_activation_lock(args: argparse.Namespace) -> int:
    """Hold the workspace activation lock (shared or exclusive) until stdin closes."""

    try:
        with workspace_activation_lock(
            Path(args.workspace),
            mode=args.mode,
            operation=args.operation,
            language=args.language,
        ):
            print(dumps({"status": "locked"}), flush=True)
            sys.stdin.buffer.read()
    except BookLockContentionError as error:
        sys.stderr.write(f"{error}\n")
        return 3
    return 0


def _lock_internal(args: argparse.Namespace) -> int:
    """内部 worker：只读 compiled/ 与 stdin，从不直接写 tracked 文件。

    候选 lock 一律写到 stdout；调用方（TypeScript `lock-book` 编排器）负责原子落盘。
    这里绝不触碰 book-map.yaml——语义声明只由 TypeScript 校验后转成 source manifest。
    """
    if not args.source_manifest_stdin:
        sys.stderr.write("必须显式传入 --source-manifest-stdin\n")
        return 2
    book_key = args.book_key
    if not BOOK_KEY_PATTERN.fullmatch(book_key):
        sys.stderr.write(f"非法 bookKey：{book_key!r}\n")
        return 2

    compiled_root = Path(args.compiled_root).resolve()
    package_target = (compiled_root / "books" / book_key).resolve()
    if not package_target.is_relative_to(compiled_root):
        sys.stderr.write(f"bookKey {book_key!r} 会读到 compiled 根目录之外：{package_target}\n")
        return 2

    try:
        raw_stdin = sys.stdin.buffer.read()
    except OSError as error:
        sys.stderr.write(f"读取 stdin 失败：{error}\n")
        return 2

    try:
        result = run_lock_internal(
            compiled_root=compiled_root,
            book_key=book_key,
            source_manifest_bytes=raw_stdin,
            previous_lock_path=Path(args.previous_lock) if args.previous_lock else None,
            confirmed_labels=frozenset(args.confirm),
        )
    except (SourceHintError, BookPackageReadError, LockError, LockInternalError, ValueError) as error:
        sys.stderr.write(f"lock-internal 失败：{error}\n")
        return 2

    sys.stdout.write(dumps_file(result.lock))
    if result.isolated_labels:
        sys.stderr.write(f"隔离来源，需要 Agent 回读确认：{', '.join(result.isolated_labels)}\n")
        return 1
    sys.stderr.write(f"全部来源已解析：{', '.join(sorted(result.lock.keys()))}\n")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv if argv is not None else sys.argv[1:])
    if args.command == "analyze":
        return _analyze(args)
    if args.command in ("build", "update"):
        return run_workflow_command(args.command, args)
    if args.command == "resolver-fingerprint":
        return _resolver_fingerprint(args)
    if args.command == "parser-fingerprint":
        sys.stdout.write(parser_fingerprint(DEFAULT_PARSER_CONFIG) + "\n")
        return 0
    if args.command == "parser-capabilities":
        print(dumps(build_capabilities_report()))
        return 0
    if args.command == "resolve":
        return _resolve(args)
    if args.command == "hold-book-lock":
        return _hold_book_lock(args)
    if args.command == "hold-activation-lock":
        return _hold_workspace_activation_lock(args)
    if args.command == "curate" and args.curate_command == "lock-internal":
        return _lock_internal(args)
    raise RuntimeError(f"无法分派命令：{args.command}")


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())

"""扫描 build/update 输入表达式，生成稳定、跨语言一致的文件快照。

与 `packages/compiler/src/source-resolution/source-snapshot.ts`（P0-F Task 4）共用同一套扩展名、
排除、symlink 和排序合同；两侧对 `fixtures/workflow/source-scan-cases.json` 的每个 case 必须
产生相同的 expanded paths。见规格 §8.1、§11。
"""

from __future__ import annotations

import glob as glob_module
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.formats.registry import known_eligible_extensions
from books_to_kg.pipeline import file_sha256

#: 规格 §8.1 列出的、扫描器可识别的全部格式。RTF/MOBI/AZW/AZW3 被识别但没有 adapter，
#: 停留在 unsupported_format——继续被识别是为了让用户在报告里看到"这个文件存在，只是
#: 还不支持"，而不是像未知扩展名那样悄悄从报告中消失。
KNOWN_FORMATS: frozenset[str] = frozenset(
    {
        ".pdf", ".epub", ".docx", ".html", ".htm", ".xhtml", ".md", ".markdown", ".txt", ".text",
        ".rst", ".adoc", ".asciidoc", ".rtf", ".mobi", ".azw", ".azw3",
    }
)

#: 第一批 eligibleCandidates：EPUB、PDF、DOCX、HTML、text family——与已注册的 format
#: adapter 一一对应，不在这里单独维护一份可能漂移的清单（Task 7 §Step 3）。
ELIGIBLE_FORMATS: frozenset[str] = known_eligible_extensions()

#: 生成物根目录与运行态目录，从不参与扫描——见规格“权威与候选边界”。只在工作区根的
#: 第一级路径 segment 生效；用户自己目录里恰好叫 `dist` 的子目录不受影响。
EXCLUDED_TOP_LEVEL_DIRS: frozenset[str] = frozenset({"compiled", "curation", "dist", ".work"})


class InputScanError(RuntimeError):
    """workspace 不是绝对路径，或表达式解析失败。"""


@dataclass(frozen=True)
class ScannedFile:
    """一个被扫描器识别（`KNOWN_FORMATS` 内）的文件的稳定记录。"""

    relative_path: str  # 工作区相对 POSIX 路径
    status: str  # "eligible_candidate" | "unsupported_format"
    extension: str  # 小写，含前导点
    size: int
    mtime_ns: int
    sha256: str


@dataclass(frozen=True)
class ScanReport:
    source_inputs: tuple[str, ...]  # 原始 expressions；保持用户输入顺序，只去重
    files: tuple[ScannedFile, ...]  # 按 relative_path 排序（codepoint 序）


def _is_excluded(relative_parts: tuple[str, ...]) -> bool:
    if not relative_parts:
        return False
    if relative_parts[0] in EXCLUDED_TOP_LEVEL_DIRS:
        return True
    # 隐藏目录/文件在任意深度都排除——不止工作区根的第一级。
    return any(part.startswith(".") for part in relative_parts)


def _relative_or_none(path: Path, workspace: Path) -> Path | None:
    try:
        relative = path.resolve().relative_to(workspace)
    except ValueError:
        return None  # 落在 workspace 之外：来自绝对 glob 的匹配，不属于本次扫描范围
    if _is_excluded(relative.parts):
        return None
    return relative


def _iter_directory_files(directory: Path, workspace: Path) -> list[Path]:
    results: list[Path] = []
    for candidate in directory.rglob("*"):
        # 递归遍历中偶然遇到的 symlink 静默跳过，不中断整个目录的扫描；显式命中的
        # symlink（表达式直接指向的文件/目录）在 `_expand_expression` 里显式拒绝。
        if candidate.is_symlink() or not candidate.is_file():
            continue
        if _relative_or_none(candidate, workspace) is not None:
            results.append(candidate)
    return results


def _expand_expression(expression: str, expression_base: Path, workspace: Path) -> list[Path]:
    candidate_path = (
        expression if Path(expression).is_absolute() else str(expression_base / expression)
    )
    path = Path(candidate_path)

    if path.is_symlink():
        raise InputScanError(f"输入表达式不得直接指向 symbolic link：{expression}")
    if path.is_dir():
        return _iter_directory_files(path, workspace)
    if path.exists():
        return [path] if path.is_file() else []

    # Path 不支持绝对 glob；glob.glob() 同时覆盖绝对/相对模式，也允许 fish 用户
    # 用引号传入未被 shell 预展开的 glob。
    matches: list[Path] = []
    for match in sorted(glob_module.glob(candidate_path, recursive=True)):
        match_path = Path(match)
        if match_path.is_dir():
            matches.extend(_iter_directory_files(match_path, workspace))
        elif match_path.is_file():
            matches.append(match_path)
    return matches


def scan_inputs(
    expressions: list[str], *, workspace: Path, expression_base: Path | None = None
) -> ScanReport:
    """展开 `expressions`，返回按 `relative_path` 排序、去重的已知格式文件快照。

    只识别 `KNOWN_FORMATS`；其它扩展名的文件（图片、临时文件等）不出现在报告中，就像
    目录扫描本就会跳过它们一样。`workspace` 必须是绝对路径：排除规则、去重和最终
    `relative_path` 始终以它为基准，是报告的稳定坐标系。

    `expression_base` 是相对 `expressions` 实际解析的起点，省略时等于 `workspace`——这是
    build/update workflow 的标准形态（cwd 无关，见规格 §8.1）。两者不同仅用于兼容
    `analyze` 省略 `--workspace` 时的历史行为：相对表达式仍按调用进程的 cwd 解析，但报告
    坐标系仍统一到 `workspace`（`--out` 派生的锁工作区），两者在常规调用中通常相同，只有
    `uv run --directory parser` 这类切换了进程 cwd 的场景才会分叉。
    """
    if not workspace.is_absolute():
        raise InputScanError(f"workspace 必须是绝对路径：{workspace}")
    workspace = workspace.resolve()
    base = expression_base.resolve() if expression_base is not None else workspace

    seen_expressions: list[str] = []
    for expression in expressions:
        if expression not in seen_expressions:
            seen_expressions.append(expression)

    collected: dict[Path, Path] = {}
    for expression in seen_expressions:
        for match in _expand_expression(expression, base, workspace):
            relative = _relative_or_none(match, workspace)
            if relative is None:
                continue
            collected.setdefault(match.resolve(), match)

    records: list[ScannedFile] = []
    for resolved, original in collected.items():
        extension = resolved.suffix.lower()
        if extension not in KNOWN_FORMATS:
            continue
        relative = resolved.relative_to(workspace)
        stat = original.stat()
        records.append(
            ScannedFile(
                relative_path=relative.as_posix(),
                status="eligible_candidate" if extension in ELIGIBLE_FORMATS else "unsupported_format",
                extension=extension,
                size=stat.st_size,
                mtime_ns=stat.st_mtime_ns,
                sha256=file_sha256(resolved),
            )
        )

    records.sort(key=lambda item: item.relative_path)
    return ScanReport(source_inputs=tuple(seen_expressions), files=tuple(records))

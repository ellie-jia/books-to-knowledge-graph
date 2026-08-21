"""入库资格判定。

方案 A：`traceabilityStatus` 只有 ready / degraded / unsupported 三态，
不合格的**原因**写进 `unsupportedReason`，不编码进状态枚举。

拆分成 common gate（全部格式共用）与 format-specific gate（Task 7）：
common 检查非空章节、每章段落、最小段落/字符、anchor 唯一；EPUB 额外检查 nav/spine
字符覆盖率，PDF 额外检查空白页比例。DOCX/HTML/text 的章节直接来自文档内标题，没有
EPUB 的"外部 nav 清单"或 PDF 的"声明页数"这类独立覆盖对象可供核对——common gate 本身
就是它们完整的覆盖判定，因此没有第三个 format-specific 分支体，但分发结构仍然保留、
可见，便于以后这三种格式各自有真正独立信号时再补上。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.config import AnyParserConfig
from books_to_kg.pipeline import ParseResult

#: adapter 自己已判定的阻断原因 → 用户可读说明。不在这里的未知 reason 走通用兜底文案，
#: 而不是让 KeyError 中断整个 CLI（未来格式可能引入这里还不知道的新 reason）。
_UNSUPPORTED_REASON_MESSAGES: dict[str, str] = {
    "protected_content": "当前文件的受保护正文不受支持。",
    "ocr_required": "PDF 没有可提取的文本层，需要 OCR 处理，当前不受支持。",
    "malformed_source": "文件无法按声明的格式解析，可能已损坏或格式不符。",
    "resource_limit_exceeded": "文件超出了解析器的资源上限（大小、页数或对象数）。",
}


@dataclass(frozen=True)
class EligibilityVerdict:
    status: str
    reason: str | None
    failures: tuple[str, ...]


def _common_gate_failures(result: ParseResult, config: AnyParserConfig) -> list[str]:
    """全部格式共用：非空章节、每章段落、最小段落/字符、anchor 唯一、逐字节复跑
    （逐字节复跑本身在 cli.py 里以重复解析的方式核对，不在这里重复）。"""
    failures: list[str] = []

    if not result.chapters:
        failures.append("没有识别出任何章节。")

    per_chapter: dict[str, int] = {}
    for anchor in result.anchors:
        per_chapter[anchor.chapter_key] = per_chapter.get(anchor.chapter_key, 0) + 1

    thin = [
        c.chapter_key
        for c in result.chapters
        if per_chapter.get(c.chapter_key, 0) < config.min_chapter_paragraphs
    ]
    if thin:
        failures.append(
            f"有 {len(thin)} 个章节的段落数低于 {config.min_chapter_paragraphs}："
            f"{', '.join(thin[:5])}。"
        )

    if len(result.anchors) < config.min_paragraph_count:
        failures.append(
            f"段落数 {len(result.anchors)} 低于配置下限 {config.min_paragraph_count}。"
        )

    body_characters = sum(len(a.text) for a in result.anchors)
    if body_characters < config.min_body_character_count:
        failures.append(
            f"正文字符数 {body_characters} 低于配置下限 {config.min_body_character_count}。"
        )

    anchor_ids = [a.anchor_id for a in result.anchors]
    if len(anchor_ids) != len(set(anchor_ids)):
        failures.append("存在 anchorId 碰撞。")

    return failures


def _epub_gate_failures(result: ParseResult, config: AnyParserConfig) -> list[str]:
    failures: list[str] = []

    if result.nav_target_count and result.resolvable_nav_target_count != result.nav_target_count:
        unresolved = result.nav_target_count - result.resolvable_nav_target_count
        failures.append(f"有 {unresolved} 个 nav target 无法解析到 linear spine。")

    # 覆盖率按**正文字符**计，不按文档数：一个巨大的未编目文档和若干很短的已编目文档
    # 在文档维度上看起来"覆盖了大多数"，实际上正文大半在编目之外。
    covered_characters = sum(len(a.text) for a in result.anchors)
    uncovered_characters = result.excluded_body_character_count
    total_characters = covered_characters + uncovered_characters
    if total_characters and hasattr(config, "min_nav_coverage_ratio"):
        ratio = covered_characters / total_characters
        if ratio < config.min_nav_coverage_ratio:
            failures.append(
                f"nav 区间正文字符覆盖率 {ratio:.2f} 低于配置下限 "
                f"{config.min_nav_coverage_ratio}（已覆盖 {covered_characters} 字符，"
                f"未编目 {uncovered_characters} 字符）。"
            )

    return failures


def _pdf_gate_failures(result: ParseResult, config: AnyParserConfig) -> list[str]:
    """聚合段落/字符阈值可能被少数真正有正文的页面撑过，掩盖"大部分页面其实是扫描
    图片"的情况——空白页比例是独立于聚合阈值的信号，按页数比例衡量。"""
    failures: list[str] = []
    page_count = result.physical_unit_count
    max_ratio = getattr(config, "max_pdf_blank_page_ratio", None)
    if page_count and max_ratio is not None:
        non_empty = result.format_diagnostics.get("non_empty_page_count", page_count)
        blank_ratio = 1 - (non_empty / page_count)
        if blank_ratio > max_ratio:
            failures.append(
                f"空白页比例 {blank_ratio:.2f} 超过配置上限 {max_ratio}"
                f"（{page_count - non_empty}/{page_count} 页没有可提取文字）。"
            )
    return failures


_FORMAT_GATES = {
    "epub": _epub_gate_failures,
    "pdf": _pdf_gate_failures,
    # docx/html/text 的章节直接来自文档内标题，没有独立于 common gate 的覆盖信号可查——
    # 分发到这里是为了让"这个格式暂时没有额外检查"这件事本身可见，而不是悄悄没有分支。
    "docx": lambda result, config: [],
    "html": lambda result, config: [],
    "text": lambda result, config: [],
}


def evaluate_eligibility(result: ParseResult, config: AnyParserConfig) -> EligibilityVerdict:
    if result.unsupported_reason is not None:
        message = _UNSUPPORTED_REASON_MESSAGES.get(
            result.unsupported_reason, f"当前文件不受支持（{result.unsupported_reason}）。"
        )
        return EligibilityVerdict(status="unsupported", reason=result.unsupported_reason, failures=(message,))

    failures = _common_gate_failures(result, config)
    format_gate = _FORMAT_GATES.get(result.source_format)
    if format_gate is not None:
        failures.extend(format_gate(result, config))

    if failures:
        return EligibilityVerdict(
            status="degraded", reason="insufficient_content", failures=tuple(failures)
        )
    return EligibilityVerdict(status="ready", reason=None, failures=())

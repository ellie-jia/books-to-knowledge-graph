"""入库资格判定。

方案 A：`traceabilityStatus` 只有 ready / degraded / unsupported 三态，
不合格的**原因**写进 `unsupportedReason`，不编码进状态枚举。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.config import ParserConfig
from books_to_kg.pipeline import ParseResult


@dataclass(frozen=True)
class EligibilityVerdict:
    status: str
    reason: str | None
    failures: tuple[str, ...]


def evaluate_eligibility(result: ParseResult, config: ParserConfig) -> EligibilityVerdict:
    if result.unsupported_reason == "protected_content":
        return EligibilityVerdict(
            status="unsupported",
            reason="protected_content",
            failures=("当前文件的受保护正文不受支持。",),
        )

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

    if result.nav_target_count and result.resolvable_nav_target_count != result.nav_target_count:
        unresolved = result.nav_target_count - result.resolvable_nav_target_count
        failures.append(f"有 {unresolved} 个 nav target 无法解析到 linear spine。")

    anchor_ids = [a.anchor_id for a in result.anchors]
    if len(anchor_ids) != len(set(anchor_ids)):
        failures.append("存在 anchorId 碰撞。")

    # 覆盖率按**正文字符**计，不按文档数：一个巨大的未编目文档和若干很短的已编目文档
    # 在文档维度上看起来"覆盖了大多数"，实际上正文大半在编目之外。
    covered_characters = sum(len(a.text) for a in result.anchors)
    uncovered_characters = result.excluded_body_character_count
    total_characters = covered_characters + uncovered_characters
    if total_characters:
        ratio = covered_characters / total_characters
        if ratio < config.min_nav_coverage_ratio:
            failures.append(
                f"nav 区间正文字符覆盖率 {ratio:.2f} 低于配置下限 "
                f"{config.min_nav_coverage_ratio}（已覆盖 {covered_characters} 字符，"
                f"未编目 {uncovered_characters} 字符）。"
            )

    if failures:
        return EligibilityVerdict(
            status="degraded", reason="insufficient_content", failures=tuple(failures)
        )
    return EligibilityVerdict(status="ready", reason=None, failures=())

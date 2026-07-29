"""从 lock 与 Book Package 解析出一条来源的实际原文。

纯函数、无 I/O：调用方负责把 lock 和 Book Package 读进来。
这是 UI「查看本章」与 Agent `resolve` 命令共同的语义内核（CLI 接线属于 P0-D1）。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.anchors import Anchor


class SourceUnresolvedError(RuntimeError):
    """来源当前不可解析。调用方必须显式处理，不能退回段落序号猜测。"""


@dataclass(frozen=True)
class ResolvedSource:
    label: str
    chapter_key: str
    chapter_title: str
    anchor_ids: tuple[str, ...]
    paragraphs: tuple[str, ...]

    @property
    def text(self) -> str:
        return "\n\n".join(self.paragraphs)


def resolve_source(
    label: str,
    lock: dict,
    anchors: tuple[Anchor, ...],
    chapter_titles: dict[str, str],
) -> ResolvedSource:
    entry = lock.get(label)
    if entry is None:
        raise SourceUnresolvedError(f"lock 中没有 source label：{label}")

    status = entry["migration"]["status"]
    if status in {"changed", "ambiguous", "missing"}:
        raise SourceUnresolvedError(
            f"source label {label} 处于 {status}，需要 Agent 回读确认后才能解析"
        )

    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    anchor_ids = tuple(item["anchorId"] for item in entry["confirmed"]["anchors"])
    missing = [a for a in anchor_ids if a not in by_id]
    if missing:
        raise SourceUnresolvedError(f"source label {label} 引用了不存在的 anchorId：{missing}")

    resolved = [by_id[a] for a in anchor_ids]
    chapters = {anchor.chapter_key for anchor in resolved}
    if len(chapters) != 1:
        raise SourceUnresolvedError(f"source label {label} 的锚点跨越多个章节")
    chapter_key = resolved[0].chapter_key

    return ResolvedSource(
        label=label,
        chapter_key=chapter_key,
        chapter_title=chapter_titles.get(chapter_key, ""),
        anchor_ids=anchor_ids,
        paragraphs=tuple(anchor.text for anchor in resolved),
    )

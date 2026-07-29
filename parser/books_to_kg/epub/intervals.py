"""把 nav target 按 spine 顺序展开成内容区间。

规则（规格 §8.2）：
- 每个可解析 target 从它指向的文档开始，直到下一个 target 指向的文档为止；
- 第一个 target 之前的文档归入"未编目"区间，不丢弃；
- 同一文档上的多个 target（典型是 fragment 小节）合并为一个区间；
- Calibre split 产生的连续文档没有自己的 target，自然落进前一个区间。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.epub.container import EpubContainer
from books_to_kg.epub.nav import NavTarget


@dataclass(frozen=True)
class ContentInterval:
    label: str
    hrefs: tuple[str, ...]
    depth: int
    play_order: int
    uncatalogued: bool
    #: 落在同一起始文档上的后续 target 标签，保留供章节归一化参考
    secondary_labels: tuple[str, ...] = ()


def build_intervals(
    container: EpubContainer, targets: tuple[NavTarget, ...]
) -> tuple[ContentInterval, ...]:
    spine = [item.href for item in container.linear_spine]
    position_of = {href: index for index, href in enumerate(spine)}

    # 每个起始文档只保留第一个 target，其余作为 secondary label
    starts: dict[int, NavTarget] = {}
    secondary: dict[int, list[str]] = {}
    for target in targets:
        if not target.resolvable:
            continue
        index = position_of[target.href]
        if index in starts:
            secondary.setdefault(index, []).append(target.label)
        else:
            starts[index] = target

    intervals: list[ContentInterval] = []
    ordered_starts = sorted(starts)

    if not ordered_starts:
        if spine:
            intervals.append(
                ContentInterval("未编目", tuple(spine), depth=0, play_order=1, uncatalogued=True)
            )
        return tuple(intervals)

    if ordered_starts[0] > 0:
        intervals.append(
            ContentInterval(
                "未编目", tuple(spine[: ordered_starts[0]]), depth=0, play_order=0, uncatalogued=True
            )
        )

    for position, start in enumerate(ordered_starts):
        end = ordered_starts[position + 1] if position + 1 < len(ordered_starts) else len(spine)
        target = starts[start]
        intervals.append(
            ContentInterval(
                label=target.label,
                hrefs=tuple(spine[start:end]),
                depth=target.depth,
                play_order=target.play_order,
                uncatalogued=False,
                secondary_labels=tuple(secondary.get(start, ())),
            )
        )
    return tuple(intervals)

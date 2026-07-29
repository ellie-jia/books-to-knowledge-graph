"""把内容区间归一化为章节。

分类不是为了做出版学意义上的精确判断，只为回答一个工程问题：
哪些区间应该成为可引用的章节，哪些属于前置事项或未编目内容。
被排除的文档**必须被报告**，不能静默丢弃（规格 §8.2）。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from enum import Enum

from books_to_kg.epub.intervals import ContentInterval

#: 前置/后置事项标签。整词匹配，避免"前言不搭后语"这类正文标题被误判。
FRONT_MATTER_LABELS = frozenset(
    {
        "书名页", "版权页", "版权信息", "内容简介", "目录", "前言", "序", "序言",
        "致谢", "鸣谢", "作者简介", "译者序", "推荐序", "封面", "扉页", "insert",
        "cover", "title page", "copyright", "contents", "table of contents",
        "acknowledgements", "acknowledgments", "about the author",
    }
)

_PART_PATTERN = re.compile(r"^\s*(第\s*[0-9一二三四五六七八九十百]+\s*部分|part\s+[0-9ivxlc]+)", re.IGNORECASE)
_CHAPTER_PATTERN = re.compile(
    r"^\s*(第\s*[0-9一二三四五六七八九十百]+\s*[章节讲课]|chapter\s+[0-9ivxlc]+)", re.IGNORECASE
)


class IntervalKind(Enum):
    FRONT_MATTER = "front_matter"
    #: 标题容器：本身不是章节，其文档并入紧随其后的章节。
    CONTAINER = "container"
    CHAPTER = "chapter"
    SECTION = "section"
    UNCATALOGUED = "uncatalogued"


@dataclass(frozen=True)
class NormalizedChapter:
    chapter_key: str
    title: str
    order: int
    hrefs: tuple[str, ...]
    section_labels: tuple[str, ...] = ()


@dataclass(frozen=True)
class NormalizedChapters:
    chapters: tuple[NormalizedChapter, ...]
    excluded_hrefs: tuple[str, ...]
    kind_counts: dict[str, int] = field(default_factory=dict)


def classify_interval(
    interval: ContentInterval,
    *,
    has_deeper_follower: bool = False,
    open_chapter_depth: int | None = None,
) -> IntervalKind:
    """分类一个内容区间。

    **编号模式优先于深度。** 真实样书里带编号的章节可能出现在任意深度——《优势谈判》
    的 33 个「第 X 节」全在 depth 2，先按深度判定会把它们整体并进上级容器，
    章节边界和来源标题随之错位。

    未编号的区间才用深度与上下文判断：
    - depth 0：独立章节（如「引言 何谓优势谈判？」）；
    - 后面紧跟更深层区间：标题容器，文档并入下一章；
    - 比当前已开章节更深：小节，并入该章（如「第一章 架构之力」下的案例）；
    - 其余：它自己就是章节。

    `open_chapter_depth` 是最近一个已成章节的深度；`None` 表示尚未开章。
    """
    if interval.uncatalogued:
        return IntervalKind.UNCATALOGUED

    label = interval.label.strip()
    if label.casefold() in FRONT_MATTER_LABELS:
        return IntervalKind.FRONT_MATTER

    # 编号优先：先看是不是"第 X 部分"，再看是不是"第 X 章/节"
    if _PART_PATTERN.match(label):
        return IntervalKind.CONTAINER
    if _CHAPTER_PATTERN.match(label):
        return IntervalKind.CHAPTER

    if interval.depth == 0:
        return IntervalKind.CHAPTER
    if has_deeper_follower:
        return IntervalKind.CONTAINER
    if open_chapter_depth is not None and interval.depth > open_chapter_depth:
        return IntervalKind.SECTION
    return IntervalKind.CHAPTER


def _deeper_follower_flags(intervals: tuple[ContentInterval, ...]) -> list[bool]:
    """标注每个区间之后、下一个同层或更浅区间之前，是否存在更深层区间。"""
    flags = [False] * len(intervals)
    for index, interval in enumerate(intervals):
        for following in intervals[index + 1 :]:
            if following.depth <= interval.depth:
                break
            flags[index] = True
            break
    return flags


def normalize_chapters(intervals: tuple[ContentInterval, ...]) -> NormalizedChapters:
    chapters: list[NormalizedChapter] = []
    excluded: list[str] = []
    counts: dict[str, int] = {}
    # 容器标题下直接挂的文档，暂存到下一个章节
    pending_hrefs: list[str] = []
    flags = _deeper_follower_flags(intervals)

    open_chapter_depth: int | None = None

    for interval, has_deeper in zip(intervals, flags, strict=True):
        kind = classify_interval(
            interval, has_deeper_follower=has_deeper, open_chapter_depth=open_chapter_depth
        )
        counts[kind.value] = counts.get(kind.value, 0) + 1

        if kind in (IntervalKind.FRONT_MATTER, IntervalKind.UNCATALOGUED):
            excluded.extend(interval.hrefs)
            continue

        if kind is IntervalKind.CONTAINER:
            pending_hrefs.extend(interval.hrefs)
            continue

        if kind is IntervalKind.SECTION and chapters:
            previous = chapters[-1]
            chapters[-1] = NormalizedChapter(
                chapter_key=previous.chapter_key,
                title=previous.title,
                order=previous.order,
                hrefs=previous.hrefs + interval.hrefs,
                section_labels=previous.section_labels + (interval.label,),
            )
            continue

        order = len(chapters) + 1
        open_chapter_depth = interval.depth
        chapters.append(
            NormalizedChapter(
                chapter_key=f"ch{order:02d}",
                title=interval.label,
                order=order,
                hrefs=tuple(pending_hrefs) + interval.hrefs,
                section_labels=interval.secondary_labels,
            )
        )
        pending_hrefs = []

    # 尾部还挂着容器文档时并入最后一章，仍然不丢弃
    if pending_hrefs:
        if chapters:
            previous = chapters[-1]
            chapters[-1] = NormalizedChapter(
                chapter_key=previous.chapter_key,
                title=previous.title,
                order=previous.order,
                hrefs=previous.hrefs + tuple(pending_hrefs),
                section_labels=previous.section_labels,
            )
        else:
            excluded.extend(pending_hrefs)

    return NormalizedChapters(
        chapters=tuple(chapters), excluded_hrefs=tuple(excluded), kind_counts=counts
    )

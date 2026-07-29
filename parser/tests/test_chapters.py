import pytest

from books_to_kg.epub.chapters import IntervalKind, classify_interval, normalize_chapters
from books_to_kg.epub.intervals import ContentInterval


def _interval(label, hrefs=("text/a.xhtml",), depth=0, play_order=1, uncatalogued=False):
    return ContentInterval(
        label=label, hrefs=tuple(hrefs), depth=depth, play_order=play_order, uncatalogued=uncatalogued
    )


@pytest.mark.parametrize(
    "label",
    ["书名页", "版权页", "版权信息", "内容简介", "目录", "前言", "序", "致谢", "作者简介"],
)
def test_front_matter_labels_are_classified_as_front_matter(label):
    assert classify_interval(_interval(label)) is IntervalKind.FRONT_MATTER


@pytest.mark.parametrize("label", ["第1部分 巧用谈判策略", "第一部分 架构之力", "Part II"])
def test_part_labels_are_containers(label):
    assert classify_interval(_interval(label)) is IntervalKind.CONTAINER


@pytest.mark.parametrize(
    "label", ["第一章 架构之力", "第1章 开局", "第10节 遇到僵局时怎么办", "Chapter 3"]
)
def test_numbered_chapter_labels_are_classified_as_chapter(label):
    assert classify_interval(_interval(label)) is IntervalKind.CHAPTER


@pytest.mark.parametrize("depth", [0, 1, 2, 3])
def test_numbered_chapters_win_over_depth_at_any_level(depth):
    """《优势谈判》的 33 个「第 X 节」全在 depth 2；先按深度判定会把它们整体吞掉。"""
    assert classify_interval(_interval("第10节 遇到僵局时怎么办", depth=depth)) is IntervalKind.CHAPTER


def test_引言_counts_as_chapter_not_front_matter():
    # 引言通常有实质正文，与"目录""版权页"不同
    assert classify_interval(_interval("引言 何谓优势谈判？")) is IntervalKind.CHAPTER


def test_unnumbered_top_level_label_is_a_chapter():
    assert classify_interval(_interval("开局谈判策略")) is IntervalKind.CHAPTER


def test_unnumbered_mid_level_label_with_deeper_children_is_a_container():
    """「开局谈判策略」下面挂着「第1节…第6节」，它自己不是章节。"""
    assert (
        classify_interval(_interval("开局谈判策略", depth=1), has_deeper_follower=True)
        is IntervalKind.CONTAINER
    )


def test_unnumbered_mid_level_label_without_children_is_a_chapter():
    assert (
        classify_interval(_interval("某个小节", depth=1), has_deeper_follower=False)
        is IntervalKind.CHAPTER
    )


def test_unnumbered_label_deeper_than_the_open_chapter_is_a_section():
    """「第一章 架构之力」下的案例标题应并入该章，而不是各自成章。"""
    assert (
        classify_interval(
            _interval("美国国家橄榄球联盟中的谈判", depth=2),
            has_deeper_follower=False,
            open_chapter_depth=1,
        )
        is IntervalKind.SECTION
    )


def test_real_book_shape_produces_one_chapter_per_numbered_section():
    """还原《优势谈判》的真实层级：部分 → 无编号容器 → 编号章节。"""
    result = normalize_chapters(
        (
            _interval("第1部分 巧用谈判策略", hrefs=("text/p1.xhtml",), depth=0, play_order=1),
            _interval("开局谈判策略", hrefs=("text/s1.xhtml",), depth=1, play_order=2),
            _interval("第1节 狮子大开口", hrefs=("text/c1.xhtml",), depth=2, play_order=3),
            _interval("第2节 永远不要接受首次报价", hrefs=("text/c2.xhtml",), depth=2, play_order=4),
            _interval("中场谈判策略", hrefs=("text/s2.xhtml",), depth=1, play_order=5),
            _interval("第10节 遇到僵局时怎么办", hrefs=("text/c10.xhtml",), depth=2, play_order=6),
        )
    )
    assert [c.title for c in result.chapters] == [
        "第1节 狮子大开口",
        "第2节 永远不要接受首次报价",
        "第10节 遇到僵局时怎么办",
    ]
    # 两级容器的文档并入紧随其后的章节，不丢弃
    assert result.chapters[0].hrefs == ("text/p1.xhtml", "text/s1.xhtml", "text/c1.xhtml")
    assert result.chapters[2].hrefs == ("text/s2.xhtml", "text/c10.xhtml")


def test_uncatalogued_interval_keeps_its_own_kind():
    assert classify_interval(_interval("未编目", uncatalogued=True)) is IntervalKind.UNCATALOGUED


def test_chapters_get_sequential_keys_and_orders():
    result = normalize_chapters(
        (
            _interval("版权页", hrefs=("text/c.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
            _interval("第二章 乙", hrefs=("text/b.xhtml",), play_order=3),
        )
    )
    assert [c.chapter_key for c in result.chapters] == ["ch01", "ch02"]
    assert [c.order for c in result.chapters] == [1, 2]
    assert [c.title for c in result.chapters] == ["第一章 甲", "第二章 乙"]


def test_sections_merge_into_the_preceding_chapter():
    result = normalize_chapters(
        (
            _interval("第一章 甲", hrefs=("text/a.xhtml",), depth=1, play_order=1),
            _interval("案例", hrefs=("text/a2.xhtml",), depth=2, play_order=2),
            _interval("第二章 乙", hrefs=("text/b.xhtml",), depth=1, play_order=3),
        )
    )
    assert len(result.chapters) == 2
    assert result.chapters[0].hrefs == ("text/a.xhtml", "text/a2.xhtml")
    assert result.chapters[0].section_labels == ("案例",)
    assert result.kind_counts["section"] == 1


def test_container_intervals_do_not_become_chapters_but_their_content_is_kept():
    """容器标题本身不是章节；它下面直接挂的文档并入下一章。"""
    result = normalize_chapters(
        (
            _interval("第一部分 甲", hrefs=("text/p1.xhtml",), play_order=1),
            _interval("第一章 乙", hrefs=("text/a.xhtml",), depth=1, play_order=2),
        )
    )
    assert [c.title for c in result.chapters] == ["第一章 乙"]
    assert result.chapters[0].hrefs == ("text/p1.xhtml", "text/a.xhtml")


def test_front_matter_and_uncatalogued_are_reported_not_silently_dropped():
    result = normalize_chapters(
        (
            _interval("未编目", hrefs=("text/cover.xhtml",), uncatalogued=True, play_order=0),
            _interval("目录", hrefs=("text/toc.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
        )
    )
    assert len(result.chapters) == 1
    assert set(result.excluded_hrefs) == {"text/cover.xhtml", "text/toc.xhtml"}
    assert result.kind_counts["front_matter"] == 1
    assert result.kind_counts["uncatalogued"] == 1

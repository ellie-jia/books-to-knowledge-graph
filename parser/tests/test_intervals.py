from books_to_kg.epub.container import read_container
from books_to_kg.epub.intervals import build_intervals
from books_to_kg.epub.nav import read_nav_targets
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _intervals(tmp_path, docs, nav_points):
    path = build_epub(tmp_path / "b.epub", docs=docs, nav_points=nav_points)
    container = read_container(path)
    targets, _source = read_nav_targets(container)
    return build_intervals(container, targets)


def test_each_target_owns_documents_until_the_next_target(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/b.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/c.xhtml", paragraphs=("C。",)),
        ],
        [NavPoint(label="一", target="text/a.xhtml"), NavPoint(label="三", target="text/c.xhtml")],
    )
    assert [interval.label for interval in intervals] == ["一", "三"]
    assert intervals[0].hrefs == ("text/a.xhtml", "text/b.xhtml")
    assert intervals[1].hrefs == ("text/c.xhtml",)


def test_calibre_split_documents_join_the_same_interval(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/part0004.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/part0004_split_000.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/part0005.xhtml", paragraphs=("C。",)),
        ],
        [NavPoint(label="四", target="text/part0004.xhtml"), NavPoint(label="五", target="text/part0005.xhtml")],
    )
    assert intervals[0].hrefs == ("text/part0004.xhtml", "text/part0004_split_000.xhtml")


def test_documents_before_the_first_target_become_uncatalogued(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/cover.xhtml", paragraphs=("封面。",)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
        ],
        [NavPoint(label="一", target="text/a.xhtml")],
    )
    assert intervals[0].uncatalogued is True
    assert intervals[0].hrefs == ("text/cover.xhtml",)
    assert intervals[1].uncatalogued is False


def test_unresolvable_targets_do_not_create_intervals(tmp_path):
    intervals = _intervals(
        tmp_path,
        [FixtureDoc(href="text/a.xhtml", paragraphs=("A。",))],
        [NavPoint(label="幽灵", target="text/missing.xhtml"), NavPoint(label="一", target="text/a.xhtml")],
    )
    assert [interval.label for interval in intervals] == ["一"]


def test_every_linear_document_lands_in_exactly_one_interval(tmp_path):
    docs = [FixtureDoc(href=f"text/d{index}.xhtml", paragraphs=(f"{index}。",)) for index in range(6)]
    intervals = _intervals(
        tmp_path, docs, [NavPoint(label="二", target="text/d2.xhtml"), NavPoint(label="四", target="text/d4.xhtml")]
    )
    covered = [href for interval in intervals for href in interval.hrefs]
    assert sorted(covered) == sorted(doc.href for doc in docs)
    assert len(covered) == len(set(covered))


def test_repeated_targets_on_one_document_collapse_to_one_interval(tmp_path):
    """同一文档上的多个 fragment target 不应产生重复区间。"""
    intervals = _intervals(
        tmp_path,
        [FixtureDoc(href="text/a.xhtml", paragraphs=("A。", "B。"))],
        [NavPoint(label="一", target="text/a.xhtml"), NavPoint(label="一之二", target="text/a.xhtml#s2")],
    )
    assert len(intervals) == 1
    assert intervals[0].label == "一"
    assert intervals[0].secondary_labels == ("一之二",)

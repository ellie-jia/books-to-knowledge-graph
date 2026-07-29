from books_to_kg.epub.container import read_container
from books_to_kg.epub.nav import read_nav_targets
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _epub(tmp_path, nav_points):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("B。",)),
        ],
        nav_points=nav_points,
    )


def test_extracts_labels_hrefs_and_order(tmp_path):
    path = _epub(
        tmp_path,
        [NavPoint(label="第一章", target="text/ch01.xhtml"), NavPoint(label="第二章", target="text/ch02.xhtml")],
    )
    targets, source = read_nav_targets(read_container(path))
    assert [t.label for t in targets] == ["第一章", "第二章"]
    assert [t.href for t in targets] == ["text/ch01.xhtml", "text/ch02.xhtml"]
    assert [t.play_order for t in targets] == [1, 2]


def test_flattens_nesting_and_records_depth(tmp_path):
    path = _epub(
        tmp_path,
        [
            NavPoint(
                label="第一部分",
                target="text/ch01.xhtml",
                children=(NavPoint(label="第一节", target="text/ch01.xhtml#s1"),),
            )
        ],
    )
    targets, source = read_nav_targets(read_container(path))
    assert [t.label for t in targets] == ["第一部分", "第一节"]
    assert [t.depth for t in targets] == [0, 1]


def test_splits_fragment_from_href(tmp_path):
    path = _epub(tmp_path, [NavPoint(label="小节", target="text/ch01.xhtml#s2")])
    target = read_nav_targets(read_container(path))[0][0]
    assert target.href == "text/ch01.xhtml"
    assert target.fragment == "s2"


def test_marks_targets_pointing_outside_the_spine(tmp_path):
    path = _epub(tmp_path, [NavPoint(label="幽灵", target="text/missing.xhtml")])
    target = read_nav_targets(read_container(path))[0][0]
    assert target.resolvable is False


def test_falls_back_to_the_epub3_navigation_document(tmp_path):
    """没有 NCX 的 EPUB3 书籍不应被一律判为无目录。"""
    import zipfile

    nav_xhtml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<html xmlns="http://www.w3.org/1999/xhtml" '
        'xmlns:epub="http://www.idpf.org/2007/ops"><body>'
        '<nav epub:type="toc"><ol>'
        '<li><a href="text/ch01.xhtml">第一章</a>'
        '<ol><li><a href="text/ch01.xhtml#s1">第一节</a></li></ol></li>'
        '<li><a href="text/ch02.xhtml">第二章</a></li>'
        "</ol></nav></body></html>"
    )
    base = _epub(tmp_path, [NavPoint(label="第一章", target="text/ch01.xhtml")])
    rebuilt = tmp_path / "epub3.epub"
    with zipfile.ZipFile(base) as src, zipfile.ZipFile(rebuilt, "w") as dst:
        for name in src.namelist():
            if name == "toc.ncx":
                continue
            data = src.read(name)
            if name == "content.opf":
                data = data.replace(
                    b'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                    b'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" '
                    b'properties="nav"/>',
                )
            dst.writestr(name, data)
        dst.writestr("nav.xhtml", nav_xhtml)

    targets, source = read_nav_targets(read_container(rebuilt))
    assert source == "nav"
    assert [t.label for t in targets] == ["第一章", "第一节", "第二章"]
    assert [t.depth for t in targets] == [0, 1, 0]
    assert targets[1].fragment == "s1"


def test_returns_empty_when_no_ncx_and_no_nav(tmp_path):
    import zipfile

    path = _epub(tmp_path, [NavPoint(label="第一章", target="text/ch01.xhtml")])
    stripped = tmp_path / "no-ncx.epub"
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(stripped, "w") as dst:
        for name in src.namelist():
            if name != "toc.ncx":
                dst.writestr(name, src.read(name))
    targets, source = read_nav_targets(read_container(stripped))
    assert targets == ()
    assert source == "none"

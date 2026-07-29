import zipfile

from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def test_builds_a_readable_epub(tmp_path):
    path = build_epub(
        tmp_path / "minimal.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()
        assert names[0] == "mimetype"
        assert zf.read("mimetype") == b"application/epub+zip"
        assert "META-INF/container.xml" in names
        assert "content.opf" in names
        assert "toc.ncx" in names
        assert "text/ch01.xhtml" in names


def test_paragraph_text_survives_round_trip(tmp_path):
    path = build_epub(
        tmp_path / "text.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("占位正文。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        assert "占位正文。" in zf.read("text/ch01.xhtml").decode("utf-8")


def test_can_declare_encryption(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        encrypted_hrefs=("fonts/x.otf",),
        encryption_algorithm="http://www.idpf.org/2008/embedding",
    )
    with zipfile.ZipFile(path) as zf:
        assert "META-INF/encryption.xml" in zf.namelist()


def test_generated_epub_is_byte_identical_across_runs(tmp_path):
    """夹具本身必须确定：否则 sourceSha256 每次都变，Task 14 的 golden 无法提交。"""
    import hashlib

    def build(name):
        return build_epub(
            tmp_path / name,
            docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
            nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        ).read_bytes()

    assert hashlib.sha256(build("a.epub")).digest() == hashlib.sha256(build("b.epub")).digest()


def test_spine_order_follows_the_docs_list_not_the_href_alphabet(tmp_path):
    path = build_epub(
        tmp_path / "order.epub",
        docs=[
            FixtureDoc(href="text/b.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
        ],
        nav_points=[NavPoint(label="B", target="text/b.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        opf = zf.read("content.opf").decode("utf-8")
        assert opf.index('idref="d0"') < opf.index('idref="d1"')

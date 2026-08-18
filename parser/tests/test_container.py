import codecs
import zipfile

import pytest

from books_to_kg.epub.container import EpubStructureError, read_container
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _two_doc_epub(tmp_path, **kwargs):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",), title="第一章"),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("B。",), title="第二章"),
        ],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        **kwargs,
    )


def test_reads_metadata(tmp_path):
    container = read_container(_two_doc_epub(tmp_path, title="书名", author="作者", language="zh-CN"))
    assert container.title == "书名"
    assert container.author == "作者"
    assert container.language == "zh-CN"


def test_spine_preserves_declared_order(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert [item.href for item in container.linear_spine] == ["text/ch01.xhtml", "text/ch02.xhtml"]


@pytest.mark.parametrize(
    "original,replacement,error",
    [
        ('<itemref idref="d1"/>', "<itemref/>", "缺少 idref"),
        ('<itemref idref="d1"/>', '<itemref idref="missing"/>', "不存在的 idref"),
    ],
)
def test_rejects_invalid_spine_itemrefs_instead_of_silently_omitting_content(
    tmp_path, original, replacement, error
):
    path = _two_doc_epub(tmp_path)
    with zipfile.ZipFile(path) as source:
        opf = source.read("content.opf").decode("utf-8")
    broken = _rewritten(
        tmp_path,
        "broken-spine.epub",
        "content.opf",
        opf.replace(original, replacement).encode("utf-8"),
    )
    with pytest.raises(EpubStructureError, match=error):
        read_container(broken)


def test_excludes_non_linear_items_from_linear_spine(tmp_path):
    path = build_epub(
        tmp_path / "nl.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/notes.xhtml", paragraphs=("N。",), linear=False),
        ],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    container = read_container(path)
    assert [item.href for item in container.linear_spine] == ["text/ch01.xhtml"]
    assert "text/notes.xhtml" in container.non_linear_hrefs


def test_resolves_opf_relative_hrefs(tmp_path):
    """OPF 位于子目录时，spine href 必须解析为 zip 内的完整路径。"""
    path = build_epub(
        tmp_path / "nested.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    container = read_container(path)
    with_zip = container.read_text("text/ch01.xhtml")
    assert "A。" in with_zip


def test_reads_percent_encoded_manifest_href_from_decoded_zip_member(tmp_path):
    """部分 EPUB 的 OPF 编码空格，但 ZIP 成员名保留普通空格。"""
    encoded_href = "text/chapter%201.xhtml"
    decoded_href = "text/chapter 1.xhtml"
    source = build_epub(
        tmp_path / "encoded-space.epub",
        docs=[FixtureDoc(href=encoded_href, paragraphs=("编码路径正文。",))],
        nav_points=[NavPoint(label="第一章", target=encoded_href)],
    )
    rewritten = tmp_path / "decoded-member.epub"
    with zipfile.ZipFile(source) as src, zipfile.ZipFile(rewritten, "w") as dst:
        for member in src.namelist():
            target = decoded_href if member == encoded_href else member
            dst.writestr(target, src.read(member))

    container = read_container(rewritten)

    assert container.linear_spine[0].href == encoded_href
    assert "编码路径正文。" in container.read_text(encoded_href)


def test_prefers_exact_percent_encoded_zip_member(tmp_path):
    """编码和未编码成员同时存在时，OPF 精确指向的成员必须优先。"""
    encoded_href = "text/chapter%201.xhtml"
    path = build_epub(
        tmp_path / "both-members.epub",
        docs=[FixtureDoc(href=encoded_href, paragraphs=("编码成员。",))],
        nav_points=[NavPoint(label="第一章", target=encoded_href)],
        extra_files={"text/chapter 1.xhtml": "<html><p>未编码成员。</p></html>"},
    )

    assert "编码成员。" in read_container(path).read_text(encoded_href)


def test_missing_percent_encoded_and_decoded_members_still_fails(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))

    with pytest.raises(KeyError):
        container.read_bytes("text/missing%20chapter.xhtml")


def test_reports_ncx_href(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert container.ncx_href == "toc.ncx"


def _rewritten(tmp_path, name, target, data: bytes):
    """复制一本样书，把其中一个成员换成给定字节。"""
    import zipfile

    base = _two_doc_epub(tmp_path)
    out = tmp_path / name
    with zipfile.ZipFile(base) as src, zipfile.ZipFile(out, "w") as dst:
        for member in src.namelist():
            dst.writestr(member, data if member == target else src.read(member))
    return out


def test_strict_decoding_rejects_invalid_utf8(tmp_path):
    """解码失败不能被 replace 成 U+FFFD 后继续——那会产出看似 ready 实则损坏的来源。"""
    broken = _rewritten(
        tmp_path, "broken-utf8.epub", "text/ch01.xhtml", b"<html><p>\xff\xfe</p></html>"
    )
    with pytest.raises(EpubStructureError, match="UTF-8"):
        read_container(broken).read_text("text/ch01.xhtml")


def test_utf16_content_documents_are_decoded_not_rejected(tmp_path):
    """EPUB 允许 UTF-16。只认 UTF-8 会把合法书籍误判为损坏。"""
    source = '<?xml version="1.0" encoding="UTF-16"?><html><p>正文内容。</p></html>'
    for label, encoding in (("le", "utf-16-le"), ("be", "utf-16-be")):
        bom = codecs.BOM_UTF16_LE if label == "le" else codecs.BOM_UTF16_BE
        path = _rewritten(
            tmp_path, f"utf16-{label}.epub", "text/ch01.xhtml", bom + source.encode(encoding)
        )
        assert "正文内容。" in read_container(path).read_text("text/ch01.xhtml")


def test_utf8_bom_is_stripped_not_treated_as_content(tmp_path):
    path = _rewritten(
        tmp_path,
        "bom.epub",
        "text/ch01.xhtml",
        codecs.BOM_UTF8 + b"<html><p>\xe6\xad\xa3\xe6\x96\x87</p></html>",
    )
    assert read_container(path).read_text("text/ch01.xhtml").startswith("<html>")


def test_an_encoding_epub_does_not_allow_is_rejected_rather_than_guessed(tmp_path):
    """猜编码会产出乱码正文，只是更难发现。宁可让这本书解析失败。"""
    path = _rewritten(
        tmp_path,
        "gbk.epub",
        "text/ch01.xhtml",
        '<?xml version="1.0" encoding="GBK"?><html><p>正文</p></html>'.encode("gbk"),
    )
    with pytest.raises(EpubStructureError, match="gbk"):
        read_container(path).read_text("text/ch01.xhtml")


def test_container_xml_is_parsed_as_xml_not_scraped_with_a_regex(tmp_path):
    """注释里的 full-path 不是 rootfile 声明。正则会当真，XML 解析不会。"""
    decoyed = _rewritten(
        tmp_path,
        "decoy.epub",
        "META-INF/container.xml",
        (
            '<?xml version="1.0"?>'
            '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            "<!-- full-path=\"does-not-exist.opf\" -->"
            '<rootfiles><rootfile full-path="content.opf" '
            'media-type="application/oebps-package+xml"/></rootfiles>'
            "</container>"
        ).encode("utf-8"),
    )
    assert read_container(decoyed).opf_href == "content.opf"


def test_manifest_media_types_are_exposed_for_encryption_classification(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert container.manifest_media_types["text/ch01.xhtml"] == "application/xhtml+xml"


def test_raises_on_missing_opf(tmp_path):
    broken = tmp_path / "broken.epub"
    import zipfile

    with zipfile.ZipFile(broken, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip")
    with pytest.raises(EpubStructureError):
        read_container(broken)

import zipfile
from dataclasses import replace

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.safety import ArchiveUnsafeError, assert_archive_safe, safe_fromstring


def _zip(tmp_path, entries):
    path = tmp_path / "a.zip"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return path


def test_accepts_a_normal_archive(tmp_path):
    assert_archive_safe(_zip(tmp_path, {"a.txt": "hello"}), DEFAULT_PARSER_CONFIG)


def test_rejects_too_many_entries(tmp_path):
    config = replace(DEFAULT_PARSER_CONFIG, max_archive_entries=3)
    with pytest.raises(ArchiveUnsafeError, match="条目数"):
        assert_archive_safe(_zip(tmp_path, {f"f{i}.txt": "x" for i in range(5)}), config)


def test_rejects_an_oversized_entry(tmp_path):
    config = replace(DEFAULT_PARSER_CONFIG, max_entry_uncompressed_bytes=100)
    with pytest.raises(ArchiveUnsafeError, match="单文件"):
        assert_archive_safe(_zip(tmp_path, {"big.txt": "x" * 1000}), config)


def test_rejects_an_extreme_compression_ratio(tmp_path):
    config = replace(
        DEFAULT_PARSER_CONFIG,
        max_entry_uncompressed_bytes=10**9,
        max_total_uncompressed_bytes=10**9,
        max_compression_ratio=10.0,
    )
    with pytest.raises(ArchiveUnsafeError, match="压缩比"):
        assert_archive_safe(_zip(tmp_path, {"bomb.txt": "0" * 2_000_000}), config)


def test_rejects_traversing_member_paths(tmp_path):
    path = tmp_path / "evil.zip"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("../escaped.txt", "x")
    with pytest.raises(ArchiveUnsafeError, match="成员路径"):
        assert_archive_safe(path, DEFAULT_PARSER_CONFIG)


def test_rejects_duplicate_normalized_member_names(tmp_path):
    """重复成员会让 ZipFile.read(name) 的选择依赖归档实现，不能进入确定性解析链。"""
    path = tmp_path / "duplicate.zip"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("OPS/content.opf", "first")
        zf.writestr("OPS/./content.opf", "second")
    with pytest.raises(ArchiveUnsafeError, match="重复成员"):
        assert_archive_safe(path, DEFAULT_PARSER_CONFIG)


def test_xml_parser_rejects_doctype_and_entities():
    billion_laughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><root>&lol;</root>'
    with pytest.raises(ArchiveUnsafeError, match="DOCTYPE"):
        safe_fromstring(billion_laughs.encode("utf-8"))


def test_xml_parser_scans_past_a_long_leading_comment():
    """只扫前 4KB 的话，一段长注释就能把声明藏到扫描窗口之后。"""
    padded = (
        '<?xml version="1.0"?><!--' + "x" * 8000 + "-->"
        '<!DOCTYPE lolz [<!ENTITY lol "lol">]><root/>'
    )
    with pytest.raises(ArchiveUnsafeError, match="DOCTYPE"):
        safe_fromstring(padded.encode("utf-8"))


def test_xml_parser_accepts_ordinary_documents():
    assert safe_fromstring(b"<root><child/></root>").tag == "root"


@pytest.mark.parametrize(
    "bom, encoding",
    [(b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be")],
    ids=["utf-16-le", "utf-16-be"],
)
def test_xml_parser_rejects_doctype_and_entities_in_utf16(bom, encoding):
    """UTF-16 里 ASCII 字符间插着空字节，纯字节正则找不到 <!DOCTYPE——EPUB 明确允许
    UTF-16 内容（见 container.py 的 decode_xml），这个编码不能被安全扫描漏过。
    """
    billion_laughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><root>&lol;</root>'
    with pytest.raises(ArchiveUnsafeError, match="DOCTYPE"):
        safe_fromstring(bom + billion_laughs.encode(encoding))


@pytest.mark.parametrize(
    "bom, encoding",
    [(b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be")],
    ids=["utf-16-le", "utf-16-be"],
)
def test_xml_parser_accepts_ordinary_utf16_documents(bom, encoding):
    ordinary = '<?xml version="1.0"?><root><child/></root>'
    element = safe_fromstring(bom + ordinary.encode(encoding))
    assert element.tag == "root"

"""formats/docx.py 的安全闸门：复用 epub/safety.py，逐项证明它对 DOCX 同样生效。"""

from __future__ import annotations

import zipfile
from dataclasses import replace

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.safety import ArchiveUnsafeError
from books_to_kg.formats.docx import DocxFormatError, extract_docx
from tests.test_docx_adapter import _CONTENT_TYPES, _RELS, _STYLES, _core_xml, _document_xml, _p


def _write_raw_docx(tmp_path, *, document_xml_override: str | bytes | None = None, extra_names: dict[str, bytes] | None = None):
    path = tmp_path / "book.docx"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        document_xml = document_xml_override if document_xml_override is not None else _document_xml(_p("Chapter", style="Heading1") + _p("Body."))
        zf.writestr("word/document.xml", document_xml)
        zf.writestr("word/styles.xml", _STYLES)
        zf.writestr("docProps/core.xml", _core_xml())
        for name, data in (extra_names or {}).items():
            zf.writestr(name, data)
    return path


def test_zip_path_traversal_member_is_rejected(tmp_path):
    path = tmp_path / "book.docx"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("word/document.xml", _document_xml(_p("Chapter", style="Heading1")))
        info = zipfile.ZipInfo("../../etc/passwd")
        zf.writestr(info, "malicious")
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_absolute_path_member_is_rejected(tmp_path):
    path = tmp_path / "book.docx"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("word/document.xml", _document_xml(_p("Chapter", style="Heading1")))
        info = zipfile.ZipInfo("/etc/passwd")
        zf.writestr(info, "malicious")
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_compression_bomb_exceeding_ratio_cap_is_rejected(tmp_path):
    path = tmp_path / "book.docx"
    huge_repetitive = b"0" * (5 * 1024 * 1024)  # highly compressible: real ratio >> config cap
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("word/document.xml", _document_xml(_p("Chapter", style="Heading1")))
        zf.writestr("word/bomb.bin", huge_repetitive)
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_entry_exceeding_max_uncompressed_bytes_is_rejected(tmp_path):
    tight_config = replace(DEFAULT_PARSER_CONFIG, max_entry_uncompressed_bytes=100, max_compression_ratio=1_000_000)
    path = _write_raw_docx(tmp_path)
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, tight_config)


def test_too_many_archive_entries_is_rejected(tmp_path):
    tight_config = replace(DEFAULT_PARSER_CONFIG, max_archive_entries=3)
    path = _write_raw_docx(tmp_path)  # 5 real entries: Content_Types, .rels, document, styles, core
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, tight_config)


def test_doctype_declaration_in_document_xml_is_rejected(tmp_path):
    malicious = (
        '<?xml version="1.0"?>'
        "<!DOCTYPE w:document [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]>"
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>"
    )
    path = _write_raw_docx(tmp_path, document_xml_override=malicious)
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_billion_laughs_entity_expansion_is_rejected(tmp_path):
    malicious = (
        '<?xml version="1.0"?>'
        "<!DOCTYPE lolz [<!ENTITY lol \"lol\"><!ENTITY lol2 \"&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;\">]>"
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>&lol2;</w:t></w:r></w:p></w:body></w:document>"
    )
    path = _write_raw_docx(tmp_path, document_xml_override=malicious)
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_corrupted_document_xml_is_rejected(tmp_path):
    path = _write_raw_docx(tmp_path, document_xml_override=b"<w:document><this is not well-formed xml")
    with pytest.raises((ArchiveUnsafeError, DocxFormatError, SyntaxError, ValueError)):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_missing_document_xml_part_is_rejected(tmp_path):
    path = tmp_path / "book.docx"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
    with pytest.raises(DocxFormatError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)


def test_duplicate_archive_member_is_rejected(tmp_path):
    path = tmp_path / "book.docx"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("word/document.xml", _document_xml(_p("Chapter", style="Heading1")))
        zf.writestr("word/document.xml", _document_xml(_p("Different", style="Heading1")))
    with pytest.raises(ArchiveUnsafeError):
        extract_docx(path, DEFAULT_PARSER_CONFIG)

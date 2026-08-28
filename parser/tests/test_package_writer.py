"""Book Package manifest persistence, including the historical parser descriptor."""

from __future__ import annotations

import json

import re

from books_to_kg.config import DEFAULT_PARSER_CONFIG, parser_descriptor, parser_fingerprint
from books_to_kg.package_writer import package_id, write_book_package
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

_PACKAGE_ID = re.compile(r"^pkg_[0-9a-f]{64}$")


def _book(tmp_path):
    return build_epub(
        tmp_path / "descriptor.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("合成正文一。", "合成正文二。"))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )


def test_manifest_persists_the_exact_descriptor_that_created_its_fingerprint(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="descriptor-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)

    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    expected = parser_descriptor(DEFAULT_PARSER_CONFIG, source_format="epub", parser_profile="epub-v1")
    assert manifest["bookPackageSchemaVersion"] == 4
    assert manifest["sourceFormat"] == "epub"
    assert manifest["parserProfile"] == "epub-v1"
    assert manifest["parserDescriptor"] == expected
    assert manifest["parserDescriptor"]["parserFingerprint"] == manifest["parserFingerprint"]
    assert manifest["parserFingerprint"] == parser_fingerprint(
        DEFAULT_PARSER_CONFIG, source_format="epub", parser_profile="epub-v1"
    )


def test_package_id_is_deterministic_and_content_addressed():
    first = package_id("sha256:" + "a" * 64, "parser_abc123def456")
    second = package_id("sha256:" + "a" * 64, "parser_abc123def456")
    different_source = package_id("sha256:" + "b" * 64, "parser_abc123def456")
    different_parser = package_id("sha256:" + "a" * 64, "parser_000000000000")

    assert _PACKAGE_ID.match(first)
    assert first == second
    assert first != different_source
    assert first != different_parser


def test_descriptor_is_not_inferred_after_parse(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="descriptor-book", config=DEFAULT_PARSER_CONFIG)
    assert result.parser_descriptor["parserFingerprint"] == result.parser_fingerprint
    assert result.source_format == "epub"
    assert result.parser_profile == "epub-v1"
    assert result.parser_descriptor["formatConfig"] == {
        "sourceFormat": "epub",
        "unicode_normalization": "NFC",
        "extraction_backend": "stdlib-zipfile-elementtree-htmlparser",
        "min_paragraph_characters": 2,
        "min_paragraph_count": 50,
        "min_body_character_count": 20000,
        "min_nav_coverage_ratio": 0.6,
        "min_chapter_paragraphs": 1,
        "max_archive_entries": 5000,
        "max_entry_uncompressed_bytes": 50 * 1024 * 1024,
        "max_total_uncompressed_bytes": 300 * 1024 * 1024,
        "max_compression_ratio": 200.0,
        "text_unit_contract": "unicode-scalar-v1",
        "max_paragraph_unicode_scalars": 12_000,
        "max_paragraph_utf8_bytes": 36_000,
    }

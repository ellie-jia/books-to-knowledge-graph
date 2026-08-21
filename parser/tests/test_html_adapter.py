"""formats/html.py：固定 stdlib html.parser backend 的 HTML adapter。"""

from __future__ import annotations

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.formats.html import HtmlFormatError, extract_html
from books_to_kg.formats.registry import get_adapter


def _write_bytes(tmp_path, name: str, data: bytes):
    path = tmp_path / name
    path.write_bytes(data)
    return path


def _write(tmp_path, name: str, content: str):
    return _write_bytes(tmp_path, name, content.encode("utf-8"))


BASE_HTML = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>测试书</title>
<meta name="author" content="测试作者">
<style>body {{ color: red; }}</style>
<script>console.log("must be excluded");</script>
</head>
<body>
<noscript>must be excluded</noscript>
<h1>测试书</h1>
<h2>第一章</h2>
<p>第一段内容。</p>
<h2>第二章</h2>
<p>第二段内容。</p>
</body>
</html>
"""


def test_extracts_title_author_language_from_metadata(tmp_path):
    path = _write(tmp_path, "book.html", BASE_HTML)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "测试书"
    assert result.author == "测试作者"
    assert result.language == "zh-CN"


def test_h1_to_h6_form_chapter_boundaries(tmp_path):
    html = (
        "<html><head><title>Book</title></head><body>"
        "<h1>Book</h1>"
        "<h2>Chapter One</h2><p>Body one.</p>"
        "<h2>Chapter Two</h2><p>Body two.</p>"
        "</body></html>"
    )
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert [s.title for s in result.sections] == ["Chapter One", "Chapter Two"]


def test_script_style_and_noscript_are_excluded_from_extracted_text(tmp_path):
    path = _write(tmp_path, "book.html", BASE_HTML)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    all_text = " ".join(b.text for s in result.sections for b in s.blocks)
    assert "must be excluded" not in all_text
    assert "color: red" not in all_text
    assert "console.log" not in all_text


def test_html_entities_are_decoded(tmp_path):
    html = (
        "<html><head><title>Book</title></head><body>"
        "<h1>Book</h1><h2>Ch1</h2>"
        "<p>A &amp; B &mdash; &ldquo;quoted&rdquo; with &nbsp; space.</p>"
        "</body></html>"
    )
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    text = result.sections[0].blocks[0].text
    assert "&amp;" not in text
    assert "A & B" in text
    assert "—" in text  # &mdash;
    assert "“" in text and "”" in text  # curly quotes
    # &nbsp; decodes to U+00A0, then the shared normalize_text() whitespace-folding
    # (reused from the EPUB adapter) collapses it to a regular space along with
    # everything else -- deliberately consistent with EPUB/text, not HTML-special.
    assert "with space." in text


def test_dom_path_is_recorded_for_display_only(tmp_path):
    path = _write(tmp_path, "book.html", BASE_HTML)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    block = result.sections[0].blocks[0]
    assert block.position.kind == "html"
    assert "domPath" in block.position.payload
    assert "blockIndex" in block.position.payload


def test_illegal_lang_attribute_falls_back_to_und(tmp_path):
    html = BASE_HTML.replace('lang="zh-CN"', 'lang="zzzz-not-a-real-tag"')
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.language == "und"
    assert result.title == "测试书"
    assert result.author == "测试作者"


def test_missing_author_falls_back_to_unknown(tmp_path):
    html = BASE_HTML.replace('<meta name="author" content="测试作者">', "")
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.author == "Unknown"
    assert result.title == "测试书"


def test_title_falls_back_to_first_heading_when_title_tag_is_absent(tmp_path):
    html = "<html><body><h1>Fallback Title</h1><h2>Ch1</h2><p>Body.</p></body></html>"
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "Fallback Title"
    assert result.author == "Unknown"
    assert result.language == "und"


def test_no_heading_document_is_a_single_section(tmp_path):
    html = "<html><head><title>Plain</title></head><body><p>Only prose here.</p></body></html>"
    path = _write(tmp_path, "book.html", html)
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.structure_source == "single_document"
    assert len(result.sections) == 1
    assert result.sections[0].title == "Plain"


def test_charset_meta_declares_a_non_utf8_encoding(tmp_path):
    html = (
        '<html><head><meta charset="gbk"><title>Book</title></head>'
        "<body><h1>Book</h1><h2>Ch1</h2><p>正文段落。</p></body></html>"
    )
    path = _write_bytes(tmp_path, "book.html", html.encode("gbk"))
    result = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert result.sections[0].blocks[0].text == "正文段落。"


def test_rejects_bytes_that_do_not_match_the_declared_charset(tmp_path):
    html = '<html><head><meta charset="utf-8"><title>Book</title></head><body><p>x</p></body></html>'
    bad_bytes = html.encode("utf-8").replace(b"Book", "结构".encode("gbk"))
    path = _write_bytes(tmp_path, "book.html", bad_bytes)
    with pytest.raises(HtmlFormatError):
        extract_html(path, DEFAULT_PARSER_CONFIG)


def test_two_parses_of_the_same_source_are_byte_identical(tmp_path):
    path = _write(tmp_path, "book.html", BASE_HTML)
    first = extract_html(path, DEFAULT_PARSER_CONFIG)
    second = extract_html(path, DEFAULT_PARSER_CONFIG)
    assert first == second


def test_registry_routes_html_extensions_to_the_html_adapter():
    adapter = get_adapter("html")
    assert adapter.source_format == "html"


def test_registry_adapter_extract_matches_direct_call(tmp_path):
    path = _write(tmp_path, "book.html", BASE_HTML)
    direct = extract_html(path, DEFAULT_PARSER_CONFIG)
    via_registry = get_adapter("html").extract(path, DEFAULT_PARSER_CONFIG)
    assert via_registry.title == direct.title
    assert [s.title for s in via_registry.sections] == [s.title for s in direct.sections]

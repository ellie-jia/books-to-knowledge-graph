"""pipeline.parse_source() 泛化到全部已注册 format：ParseResult 必须对每种格式都完整可用，
不止 EPUB。使用 Task 1 冻结的真实 fixture（tests/fixtures/multiformat/），不是临时构造的
最小样例——这些 fixture 本身就足以清过 DEFAULT_PARSER_CONFIG 的聚合阈值。
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.formats.protocol import UnsupportedFormatError
from books_to_kg.pipeline import parse_epub, parse_source

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "multiformat"

_CHAPTER_TITLES = (
    "第一章 结构感知解析",
    "第二章 跨格式坐标与锚点",
    "第三章 资格判定与发布边界",
)


def test_text_format_produces_a_full_parse_result():
    result = parse_source(
        FIXTURES / "ready" / "plain-book.md", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="text"
    )
    assert result.source_format == "text"
    assert result.parser_profile == "text-v1"
    assert [c.title for c in result.chapters] == list(_CHAPTER_TITLES)
    assert len(result.anchors) > 0
    assert all(a.document_ref == "document" for a in result.anchors)
    assert result.physical_unit_count == 1
    assert result.structure_source == "headings"
    assert result.format_diagnostics["structure_source"] == "headings"
    assert result.unsupported_reason is None


def test_html_format_produces_a_full_parse_result():
    result = parse_source(
        FIXTURES / "ready" / "structured-book.html", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="html"
    )
    assert result.source_format == "html"
    assert result.parser_profile == "html-v1"
    assert [c.title for c in result.chapters] == list(_CHAPTER_TITLES)
    assert len(result.anchors) > 0
    assert all(a.document_ref == "document" for a in result.anchors)
    assert result.physical_unit_count == 1
    assert result.unsupported_reason is None


def test_docx_format_produces_a_full_parse_result():
    result = parse_source(
        FIXTURES / "ready" / "structured-book.docx", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="docx"
    )
    assert result.source_format == "docx"
    assert result.parser_profile == "docx-v1"
    assert [c.title for c in result.chapters] == list(_CHAPTER_TITLES)
    assert len(result.anchors) > 0
    assert all(a.document_ref == "word/document.xml" for a in result.anchors)
    assert result.physical_unit_count == 1
    assert result.unsupported_reason is None


def test_text_format_fingerprint_reflects_the_actually_passed_in_config():
    """text/html/docx 的 adapter 真的会用调用方传入的 config 过滤段落——fingerprint 必须
    随之改变，不能像 PDF 那样悄悄总是用默认配置（那会让 fingerprint 与实际解析行为脱节）。"""
    default_result = parse_source(
        FIXTURES / "ready" / "plain-book.md", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="text"
    )
    custom_config = replace(DEFAULT_PARSER_CONFIG, min_paragraph_characters=DEFAULT_PARSER_CONFIG.min_paragraph_characters + 1)
    custom_result = parse_source(
        FIXTURES / "ready" / "plain-book.md", book_key="b", config=custom_config, source_format="text"
    )
    assert custom_result.parser_fingerprint != default_result.parser_fingerprint


def test_pdf_format_produces_a_full_parse_result_and_uses_its_own_config_regardless_of_passed_config():
    # PDF 的 fingerprint/资源预算只认 PdfParserConfig；这里故意传入毫不相关的 EPUB 形状
    # ParserConfig，验证 parse_source 没有把它错误地喂给 PDF adapter。
    result = parse_source(
        FIXTURES / "ready" / "text-layer-book.pdf", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="pdf"
    )
    assert result.source_format == "pdf"
    assert result.parser_profile == "pdf-text-v1"
    assert result.physical_unit_count == 9
    assert result.format_diagnostics["non_empty_page_count"] == 9
    assert result.format_diagnostics["structure_source"] == "outline"
    assert result.structure_source == "outline"
    assert len(result.anchors) > 0
    assert all(a.document_ref.startswith("page/") for a in result.anchors)
    assert result.unsupported_reason is None
    assert "pdf-text-v1" in result.parser_fingerprint or result.parser_descriptor["parserProfile"] == "pdf-text-v1"


def test_blocked_pdf_short_circuits_to_unsupported_with_no_chapters_or_anchors():
    result = parse_source(
        FIXTURES / "blocked" / "image-only-book.pdf", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="pdf"
    )
    assert result.traceability_status == "unsupported"
    assert result.unsupported_reason == "ocr_required"
    assert result.chapters == ()
    assert result.anchors == ()


def test_unknown_format_still_raises_unsupported_format_error(tmp_path):
    junk = tmp_path / "book.rtf"
    junk.write_bytes(b"{\\rtf1 placeholder}")
    with pytest.raises(UnsupportedFormatError):
        parse_source(junk, book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="rtf")


def test_epub_path_is_unaffected_by_the_generalization(tmp_path):
    """EPUB 分支必须保持逐字节不变：新增的通用字段是附加的，不影响既有 EPUB-only 字段。"""
    from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

    path = build_epub(
        tmp_path / "b.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    result = parse_epub(path, book_key="b", config=DEFAULT_PARSER_CONFIG)
    assert result.source_format == "epub"
    assert result.structure_source == result.nav_source
    assert result.physical_unit_count == result.linear_spine_count
    assert "nav_target_count" in result.format_diagnostics

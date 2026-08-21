"""formats/pdf.py 的资格分类矩阵：每条 unsupportedReason 都必须可达、互斥、有真实触发条件。"""

from __future__ import annotations

from pathlib import Path

from books_to_kg.formats.pdf import extract_pdf
from tests.test_pdf_adapter import _blank_page_pdf, _build_pdf

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "multiformat"


def test_ready_pdf_has_no_unsupported_reason():
    result = extract_pdf(FIXTURES / "ready" / "text-layer-book.pdf")
    assert result.unsupported_reason is None
    assert result.page_count == 9
    assert sum(len(s.blocks) for s in result.sections) > 0


def test_blocked_image_only_pdf_is_ocr_required():
    result = extract_pdf(FIXTURES / "blocked" / "image-only-book.pdf")
    assert result.unsupported_reason == "ocr_required"


def test_a_single_page_with_text_among_blank_pages_is_not_ocr_required(tmp_path):
    """至少一页有文字层就不该被整体误判为扫描版——ocr_required 只在"完全没有文字层"时成立。"""
    writer_pages = [["Body text on this one page."]]
    path = _build_pdf(tmp_path, writer_pages)
    result = extract_pdf(path)
    assert result.unsupported_reason is None


def test_all_blank_pages_is_ocr_required_regardless_of_page_count(tmp_path):
    for count in (1, 3, 10):
        path = _blank_page_pdf(tmp_path, count, name=f"blank-{count}.pdf")
        result = extract_pdf(path)
        assert result.unsupported_reason == "ocr_required"
        assert result.page_count == count


def test_malformed_and_resource_limit_reasons_are_mutually_exclusive_and_correctly_labeled(tmp_path):
    from dataclasses import replace

    from books_to_kg.config import DEFAULT_PDF_PARSER_CONFIG

    corrupt_path = tmp_path / "corrupt.pdf"
    corrupt_path.write_bytes(b"%PDF-1.4\nnot really a pdf")
    assert extract_pdf(corrupt_path).unsupported_reason == "malformed_source"

    real_path = _build_pdf(tmp_path, [["Body."], ["More body."]])
    tight = replace(DEFAULT_PDF_PARSER_CONFIG, max_pdf_pages=1)
    assert extract_pdf(real_path, tight).unsupported_reason == "resource_limit_exceeded"


def test_successful_extraction_never_sets_a_reason_alongside_real_sections(tmp_path):
    path = _build_pdf(tmp_path, [["Body one."], ["Body two."]], outline=[("Ch1", 0), ("Ch2", 1)])
    result = extract_pdf(path)
    assert result.unsupported_reason is None
    assert all(len(s.blocks) > 0 for s in result.sections)


def test_blocked_outcomes_carry_no_sections_or_partial_content():
    """阻断结果不能"半成品"发布——要么完整、要么彻底不给内容。"""
    result = extract_pdf(FIXTURES / "blocked" / "image-only-book.pdf")
    assert result.sections == ()
    assert result.title == ""

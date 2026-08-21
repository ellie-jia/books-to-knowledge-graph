"""formats/pdf.py 的安全与资源预算：读取前后都要挡住不可信 PDF 消耗过多资源。"""

from __future__ import annotations

from dataclasses import replace

from books_to_kg.config import DEFAULT_PDF_PARSER_CONFIG
from books_to_kg.formats.pdf import extract_pdf
from tests.test_pdf_adapter import _build_pdf, _blank_page_pdf


def test_encrypted_pdf_with_a_real_owner_password_is_protected_content(tmp_path):
    from pypdf import PdfWriter

    plain_path = _build_pdf(tmp_path, [["Secret body."]], name="plain.pdf")
    writer = PdfWriter()
    writer.append(str(plain_path))
    writer.encrypt(user_password="", owner_password="owner-secret", permissions_flag=0)
    encrypted_path = tmp_path / "encrypted.pdf"
    with open(encrypted_path, "wb") as handle:
        writer.write(handle)

    result = extract_pdf(encrypted_path)
    # 空用户密码通常允许打开阅读；具体是否 protected_content 取决于权限位是否挡住文本抽取，
    # 这里只断言它要么正常提取、要么被明确分类为 protected_content——不能是未分类异常。
    assert result.unsupported_reason in (None, "protected_content")


def test_source_file_over_max_bytes_is_resource_limit_exceeded(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]])
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_source_bytes=10)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"


def test_indirect_object_count_over_budget_is_resource_limit_exceeded(tmp_path):
    path = _build_pdf(tmp_path, [["A."], ["B."], ["C."], ["D."]])
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_pdf_indirect_objects=3)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"


def test_page_count_over_budget_is_resource_limit_exceeded(tmp_path):
    path = _build_pdf(tmp_path, [["A."], ["B."], ["C."]])
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_pdf_pages=2)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"
    assert result.page_count == 3


def test_per_page_extracted_characters_over_budget_is_resource_limit_exceeded(tmp_path):
    path = _build_pdf(tmp_path, [["A fairly long line of body text for this test."]])
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_extracted_characters_per_page=5)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"


def test_total_extracted_characters_over_budget_is_resource_limit_exceeded(tmp_path):
    path = _build_pdf(tmp_path, [["Page one body."], ["Page two body."], ["Page three body."]])
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_extracted_characters_per_page=1000, max_extracted_characters_total=20)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"


def test_corrupted_pdf_bytes_are_malformed_source(tmp_path):
    path = tmp_path / "corrupt.pdf"
    path.write_bytes(b"%PDF-1.4\nthis is not a valid pdf body at all, no xref, no trailer")
    result = extract_pdf(path)
    assert result.unsupported_reason == "malformed_source"


def test_completely_non_pdf_bytes_are_malformed_source(tmp_path):
    path = tmp_path / "notpdf.pdf"
    path.write_bytes(b"just some random bytes, not a PDF header at all" * 10)
    result = extract_pdf(path)
    assert result.unsupported_reason == "malformed_source"


def test_zero_page_pdf_is_malformed_source(tmp_path):
    path = _build_pdf(tmp_path, [])
    result = extract_pdf(path)
    assert result.unsupported_reason == "malformed_source"


def test_budget_rejection_happens_before_expensive_page_extraction(tmp_path):
    """source bytes 预算必须在构造 PdfReader 之前就拦下，不能先解析完整本书再判定超限。"""
    # 造一个体积明显超出极小预算的合法 PDF；如果实现在读取前就检查大小，
    # 这里只应该看到 resource_limit_exceeded，而不会因为"尝试解析"而抛出其他异常。
    many_pages = [[f"Body text for page {i}."] for i in range(50)]
    path = _build_pdf(tmp_path, many_pages)
    real_size = path.stat().st_size
    tiny_budget = replace(DEFAULT_PDF_PARSER_CONFIG, max_source_bytes=real_size - 1)
    result = extract_pdf(path, tiny_budget)
    assert result.unsupported_reason == "resource_limit_exceeded"
    assert result.page_count == 0  # 从未走到页面抽取阶段


def test_image_only_pdf_stays_within_budgets_and_is_classified_ocr_required(tmp_path):
    path = _blank_page_pdf(tmp_path, 5)
    result = extract_pdf(path)
    assert result.unsupported_reason == "ocr_required"

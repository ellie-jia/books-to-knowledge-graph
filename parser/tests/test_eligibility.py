from dataclasses import replace
from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG, DEFAULT_PDF_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.pipeline import parse_epub, parse_source
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub
from tests.test_pdf_adapter import _pdf_with_page_pattern

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "multiformat"

#: 放宽门槛，让小夹具也能达到 ready
TEST_CONFIG = replace(
    DEFAULT_PARSER_CONFIG,
    min_paragraph_count=2,
    min_body_character_count=10,
    min_nav_coverage_ratio=0.5,
)

#: 放宽聚合阈值，隔离出 PDF 空白页比例这一个 gate 单独测试。
PDF_TEST_CONFIG = replace(
    DEFAULT_PDF_PARSER_CONFIG,
    min_paragraph_count=1,
    min_body_character_count=1,
    max_pdf_blank_page_ratio=0.5,
)


def _good_book(tmp_path):
    return build_epub(
        tmp_path / "good.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def test_a_well_formed_book_is_ready(tmp_path):
    result = parse_epub(_good_book(tmp_path), book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status == "ready"
    assert verdict.reason is None
    assert verdict.failures == ()


def test_too_few_paragraphs_is_not_ready(tmp_path):
    result = parse_epub(_good_book(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    assert verdict.status == "degraded"
    assert verdict.reason == "insufficient_content"
    assert any("段落数" in failure for failure in verdict.failures)


def test_protected_content_stays_unsupported(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status == "unsupported"
    assert verdict.reason == "protected_content"


def test_coverage_is_measured_in_characters_not_documents(tmp_path):
    """一个巨大的未编目文档 + 若干很短的已编目文档，按文档数会误判为达标。"""
    path = build_epub(
        tmp_path / "skewed.epub",
        docs=[
            FixtureDoc(href="text/huge.xhtml", paragraphs=("长正文。" * 400,)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("短。" * 3,)),
            FixtureDoc(href="text/b.xhtml", paragraphs=("短。" * 3,)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/huge.xhtml"),
            NavPoint(label="第一章 甲", target="text/a.xhtml"),
            NavPoint(label="第二章 乙", target="text/b.xhtml"),
        ],
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    # 3 个文档里 2 个已编目 = 67%，但正文字符覆盖率远低于 50%
    assert verdict.status != "ready"
    assert any("字符覆盖率" in failure for failure in verdict.failures)


def test_status_uses_the_three_state_enum_only(tmp_path):
    """方案 A：原因不编码进 traceabilityStatus。"""
    result = parse_epub(_good_book(tmp_path), book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status in {"ready", "degraded", "unsupported"}


def test_unresolvable_nav_targets_block_ready(tmp_path):
    path = build_epub(
        tmp_path / "ghost.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="幽灵", target="text/missing.xhtml"),
        ],
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status != "ready"
    assert any("nav target" in failure for failure in verdict.failures)


def test_any_format_level_unsupported_reason_stays_unsupported_not_degraded(tmp_path):
    """方案 A 的早退不止 EPUB 的 protected_content：PDF 的 ocr_required 等阻断原因同理。"""
    path = _pdf_with_page_pattern(tmp_path, [False, False, False], name="blank.pdf")
    result = parse_source(path, book_key="b", config=DEFAULT_PDF_PARSER_CONFIG, source_format="pdf")
    verdict = evaluate_eligibility(result, DEFAULT_PDF_PARSER_CONFIG)
    assert verdict.status == "unsupported"
    assert verdict.reason == "ocr_required"
    assert verdict.failures != ()


def test_pdf_low_blank_page_ratio_does_not_trigger_the_blank_ratio_gate(tmp_path):
    path = _pdf_with_page_pattern(tmp_path, [True, True, False], name="mostly-text.pdf")
    result = parse_source(path, book_key="b", config=PDF_TEST_CONFIG, source_format="pdf")
    verdict = evaluate_eligibility(result, PDF_TEST_CONFIG)
    assert verdict.status == "ready"


def test_pdf_high_blank_page_ratio_is_degraded_even_though_aggregate_thresholds_pass(tmp_path):
    """聚合段落/字符阈值可能被少数正文页撑过；空白页比例是独立于聚合阈值的信号。"""
    path = _pdf_with_page_pattern(tmp_path, [True, False, False, False], name="mostly-blank.pdf")
    result = parse_source(path, book_key="b", config=PDF_TEST_CONFIG, source_format="pdf")
    verdict = evaluate_eligibility(result, PDF_TEST_CONFIG)
    assert verdict.status == "degraded"
    assert any("空白页" in failure for failure in verdict.failures)


def test_docx_html_text_ready_fixtures_clear_eligibility_through_common_gates_alone(tmp_path):
    """DOCX/HTML/text 没有独立的 nav/spine 或空白页概念——common gate 本身就是完整的覆盖判定；
    这里用 Task 1 冻结的真实 fixture 验证这条路径真的能走到 ready，不是形同虚设的分支。"""
    for filename, source_format in (
        ("plain-book.md", "text"),
        ("structured-book.html", "html"),
        ("structured-book.docx", "docx"),
    ):
        result = parse_source(
            FIXTURES / "ready" / filename, book_key="b", config=DEFAULT_PARSER_CONFIG, source_format=source_format
        )
        verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
        assert verdict.status == "ready", f"{filename}: {verdict.failures}"


def test_error_message_offers_no_circumvention_advice(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    verdict = evaluate_eligibility(parse_epub(path, book_key="b", config=TEST_CONFIG), TEST_CONFIG)
    joined = " ".join(verdict.failures)
    for forbidden in ("解除", "破解", "去除", "DRM", "工具"):
        assert forbidden not in joined

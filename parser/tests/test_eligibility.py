from dataclasses import replace

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

#: 放宽门槛，让小夹具也能达到 ready
TEST_CONFIG = replace(
    DEFAULT_PARSER_CONFIG,
    min_paragraph_count=2,
    min_body_character_count=10,
    min_nav_coverage_ratio=0.5,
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

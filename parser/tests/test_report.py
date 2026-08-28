"""parse-report.json 的跨格式契约（Task 7 §Step 2）：common 字段在顶层，EPUB-only 与
PDF-only 诊断分别嵌进 `formatDiagnostics.epub` / `formatDiagnostics.pdf`，不再散落顶层。
"""

from __future__ import annotations

from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG, DEFAULT_PDF_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.package_writer import package_id as compute_package_id
from books_to_kg.pipeline import parse_epub, parse_source
from books_to_kg.report import build_report
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "multiformat"

_COMMON_KEYS = {
    "parserName",
    "parserFingerprint",
    "bookKey",
    "sourceFile",
    "sourceSha256",
    "packageId",
    "packageRoot",
    "sourceGranularity",
    "sourceFormat",
    "parserProfile",
    "structureSource",
    "physicalUnitCount",
    "traceabilityStatus",
    "unsupportedReason",
    "invisibleCharactersRemoved",
    "chapterCount",
    "paragraphCount",
    "bodyCharacterCount",
    "emptyChapterCount",
    "shortChapterKeys",
    "duplicateTextCandidateCount",
    "byteIdenticalRerun",
    "eligibilityFailures",
    "generatedAt",
    "durationSeconds",
    "formatDiagnostics",
}

#: 曾经散落在顶层的 EPUB-only 字段；Task 7 之后必须只出现在 formatDiagnostics.epub。
_EPUB_ONLY_KEYS_MOVED_OFF_TOP_LEVEL = {
    "encryptionVerdict",
    "navTargetCount",
    "navTargetResolvableCount",
    "navSource",
    "linearSpineHrefs",
    "linearSpineCount",
    "excludedHrefCount",
    "excludedBodyCharacterCount",
    "intervalKindCounts",
}


def _good_epub(tmp_path):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。")),
        ],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )


def test_epub_report_keeps_only_common_fields_at_top_level(tmp_path):
    result = parse_epub(_good_epub(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    report = build_report(result, verdict, source_path=Path("b.epub"), duration_seconds=0.1, byte_identical_rerun=True, package_id=None, package_root=None)

    assert set(report) == _COMMON_KEYS
    assert _EPUB_ONLY_KEYS_MOVED_OFF_TOP_LEVEL.isdisjoint(report)
    assert report["sourceFormat"] == "epub"
    assert report["parserProfile"] == "epub-v1"
    assert report["physicalUnitCount"] == result.linear_spine_count


def test_epub_report_nests_its_own_diagnostics_under_format_diagnostics_epub(tmp_path):
    result = parse_epub(_good_epub(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    report = build_report(result, verdict, source_path=Path("b.epub"), duration_seconds=0.1, byte_identical_rerun=True, package_id=None, package_root=None)

    epub_diagnostics = report["formatDiagnostics"]["epub"]
    assert epub_diagnostics["navTargetCount"] == result.nav_target_count
    assert epub_diagnostics["navTargetResolvableCount"] == result.resolvable_nav_target_count
    assert epub_diagnostics["navSource"] == result.nav_source
    assert epub_diagnostics["linearSpineHrefs"] == list(result.linear_spine_hrefs)
    assert epub_diagnostics["linearSpineCount"] == result.linear_spine_count
    assert epub_diagnostics["excludedHrefCount"] == len(result.excluded_hrefs)
    assert epub_diagnostics["excludedBodyCharacterCount"] == result.excluded_body_character_count
    assert epub_diagnostics["intervalKindCounts"] == result.kind_counts
    assert epub_diagnostics["encryptionVerdict"] == result.encryption_verdict
    assert list(report["formatDiagnostics"]) == ["epub"]


def test_pdf_report_nests_diagnostics_under_format_diagnostics_pdf():
    result = parse_source(
        FIXTURES / "ready" / "text-layer-book.pdf", book_key="b", config=DEFAULT_PDF_PARSER_CONFIG, source_format="pdf"
    )
    verdict = evaluate_eligibility(result, DEFAULT_PDF_PARSER_CONFIG)
    report = build_report(
        result, verdict, source_path=Path("text-layer-book.pdf"), duration_seconds=0.1, byte_identical_rerun=True, package_id=None, package_root=None,
    )

    assert set(report) == _COMMON_KEYS
    assert report["sourceFormat"] == "pdf"
    assert report["parserProfile"] == "pdf-text-v1"
    assert report["physicalUnitCount"] == 9
    assert report["structureSource"] == "outline"

    pdf_diagnostics = report["formatDiagnostics"]["pdf"]
    assert pdf_diagnostics["pageCount"] == 9
    assert pdf_diagnostics["nonEmptyPageCount"] == 9
    assert list(report["formatDiagnostics"]) == ["pdf"]


def test_text_report_nests_diagnostics_under_format_diagnostics_text():
    result = parse_source(
        FIXTURES / "ready" / "plain-book.md", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="text"
    )
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    report = build_report(result, verdict, source_path=Path("plain-book.md"), duration_seconds=0.1, byte_identical_rerun=True, package_id=None, package_root=None)

    assert report["sourceFormat"] == "text"
    assert report["physicalUnitCount"] == 1
    assert report["formatDiagnostics"]["text"]["structureSource"] == "headings"


def test_report_carries_the_caller_supplied_package_reference(tmp_path):
    result = parse_epub(_good_epub(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    expected_package_id = compute_package_id(result.source_sha256, result.parser_fingerprint)
    report = build_report(
        result,
        verdict,
        source_path=Path("b.epub"),
        duration_seconds=0.1,
        byte_identical_rerun=True,
        package_id=expected_package_id,
        package_root="compiled/books/b",
    )

    assert report["packageId"] == expected_package_id
    assert report["packageRoot"] == "compiled/books/b"


def test_report_leaves_package_reference_null_when_the_caller_has_no_package(tmp_path):
    result = parse_epub(_good_epub(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    report = build_report(
        result,
        verdict,
        source_path=Path("b.epub"),
        duration_seconds=0.1,
        byte_identical_rerun=True,
        package_id=None,
        package_root=None,
    )

    assert report["packageId"] is None
    assert report["packageRoot"] is None


def test_docx_report_camel_cases_diagnostics_keys_even_when_source_dict_already_mixes_casing():
    """docx.py 的 extra dict 混用了 snake_case 与 camelCase（extractionBackend）——report.py
    的转换必须对两种输入都产出正确的 camelCase key，不能只处理"看起来像 snake_case"的键。"""
    result = parse_source(
        FIXTURES / "ready" / "structured-book.docx", book_key="b", config=DEFAULT_PARSER_CONFIG, source_format="docx"
    )
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    report = build_report(
        result, verdict, source_path=Path("structured-book.docx"), duration_seconds=0.1, byte_identical_rerun=True, package_id=None, package_root=None,
    )

    docx_diagnostics = report["formatDiagnostics"]["docx"]
    assert docx_diagnostics["structureSource"] == "headings"
    assert "extractionBackend" in docx_diagnostics
    assert not any("_" in key for key in docx_diagnostics)

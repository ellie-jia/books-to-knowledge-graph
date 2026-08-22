"""capabilities.py：只读 locked runtime 已经注册了哪些 format adapter，不探测、不安装。"""

from __future__ import annotations

from books_to_kg.capabilities import ALL_SOURCE_FORMATS, build_capabilities_report
from books_to_kg.config import default_parser_config_for_format, parser_descriptor
from books_to_kg.formats.registry import get_adapter, known_source_formats


def test_every_registered_adapter_is_available_with_a_real_descriptor():
    report = build_capabilities_report()
    for source_format in known_source_formats():
        entry = report["formats"][source_format]
        assert entry["available"] is True
        assert entry["blockedReason"] is None
        assert entry["descriptor"] is not None
        assert entry["descriptor"]["sourceFormat"] == source_format


def test_parser_profile_is_copied_from_the_descriptor_not_independently_declared():
    """不得输出可与 descriptor 独立漂移的平行字符串——顶层 parserProfile 必须与
    descriptor.parserProfile 逐字符相同。"""
    report = build_capabilities_report()
    for source_format in known_source_formats():
        entry = report["formats"][source_format]
        assert entry["parserProfile"] == entry["descriptor"]["parserProfile"]


def test_descriptor_matches_recomputing_it_directly_for_each_format():
    report = build_capabilities_report()
    for source_format in known_source_formats():
        adapter = get_adapter(source_format)
        config = default_parser_config_for_format(source_format)
        expected = parser_descriptor(config, source_format=source_format, parser_profile=adapter.parser_profile)
        assert report["formats"][source_format]["descriptor"] == expected


def test_pdf_reports_its_parser_timeout_seconds():
    report = build_capabilities_report()
    assert report["formats"]["pdf"]["parserTimeoutSeconds"] == 120


def test_non_pdf_formats_report_no_timeout():
    report = build_capabilities_report()
    for source_format in ("epub", "text", "html", "docx"):
        assert report["formats"][source_format]["parserTimeoutSeconds"] is None


def test_rtf_is_recognized_but_unavailable_with_format_not_enabled():
    report = build_capabilities_report()
    entry = report["formats"]["rtf"]
    assert entry["available"] is False
    assert entry["blockedReason"] == "format_not_enabled"
    assert entry["descriptor"] is None
    assert entry["parserProfile"] is None


def test_calibre_ebook_is_recognized_but_unavailable_with_external_converter_required():
    report = build_capabilities_report()
    entry = report["formats"]["calibre_ebook"]
    assert entry["available"] is False
    assert entry["blockedReason"] == "external_converter_required"
    assert entry["descriptor"] is None


def test_report_covers_exactly_the_full_source_format_vocabulary():
    report = build_capabilities_report()
    assert set(report["formats"]) == set(ALL_SOURCE_FORMATS)
    assert set(ALL_SOURCE_FORMATS) == {"epub", "pdf", "docx", "html", "text", "rtf", "calibre_ebook"}


def test_report_is_fully_deterministic_across_two_calls():
    """查询命令，不是运行记录——不像 parse-report.json，不写生成时间。"""
    first = build_capabilities_report()
    second = build_capabilities_report()
    assert first == second
    assert "generatedAt" not in first

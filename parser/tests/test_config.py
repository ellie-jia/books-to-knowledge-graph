from dataclasses import replace

from books_to_kg.config import (
    BOOK_PACKAGE_SCHEMA_VERSION,
    DEFAULT_PARSER_CONFIG,
    DEFAULT_PDF_PARSER_CONFIG,
    PARSER_CODE_VERSION,
    default_parser_config_for_format,
    parser_fingerprint,
)


def _fp(config):
    return parser_fingerprint(config, source_format="epub", parser_profile="epub-v1")


def test_fingerprint_is_deterministic():
    assert _fp(DEFAULT_PARSER_CONFIG) == _fp(DEFAULT_PARSER_CONFIG)


def test_fingerprint_shape():
    assert _fp(DEFAULT_PARSER_CONFIG).startswith("parser_")
    assert len(_fp(DEFAULT_PARSER_CONFIG)) == len("parser_") + 12


def test_threshold_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, min_paragraph_count=DEFAULT_PARSER_CONFIG.min_paragraph_count + 1)
    assert _fp(changed) != _fp(DEFAULT_PARSER_CONFIG)


def test_backend_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, extraction_backend="other")
    assert _fp(changed) != _fp(DEFAULT_PARSER_CONFIG)


def test_source_format_change_changes_fingerprint():
    """sourceFormat/parserProfile 都是 fingerprint payload 的必填成员，改其一必须变指纹。"""
    assert parser_fingerprint(
        DEFAULT_PARSER_CONFIG, source_format="epub", parser_profile="epub-v2"
    ) != _fp(DEFAULT_PARSER_CONFIG)


def test_parser_fingerprint_pins_the_full_python_patch_version():
    """Parser 依赖 html.parser / ElementTree / zipfile，补丁版本可能改变解析行为。"""
    import sys

    from books_to_kg.config import fingerprint_payload

    expected = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    payload = fingerprint_payload(DEFAULT_PARSER_CONFIG, source_format="epub", parser_profile="epub-v1")
    assert payload["pythonVersion"] == expected


def test_eligibility_thresholds_are_explicit_not_implicit():
    # 规格 §8.2：阈值必须写入 config 并进入 fingerprint，不能是运行时隐式默认
    assert DEFAULT_PARSER_CONFIG.min_paragraph_count > 0
    assert DEFAULT_PARSER_CONFIG.min_body_character_count > 0
    assert 0 < DEFAULT_PARSER_CONFIG.min_nav_coverage_ratio <= 1


def test_p1b_version_bump():
    assert PARSER_CODE_VERSION == "1.2.0"
    assert BOOK_PACKAGE_SCHEMA_VERSION == 4


def test_p1b_paragraph_bound_fields_are_explicit():
    assert DEFAULT_PARSER_CONFIG.text_unit_contract == "unicode-scalar-v1"
    assert DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars == 12_000
    assert DEFAULT_PARSER_CONFIG.max_paragraph_utf8_bytes == 36_000


def test_text_unit_contract_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, text_unit_contract="unicode-scalar-v2")
    assert _fp(changed) != _fp(DEFAULT_PARSER_CONFIG)


def test_max_paragraph_unicode_scalars_change_changes_fingerprint():
    changed = replace(
        DEFAULT_PARSER_CONFIG,
        max_paragraph_unicode_scalars=DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars + 1,
    )
    assert _fp(changed) != _fp(DEFAULT_PARSER_CONFIG)


def test_max_paragraph_utf8_bytes_change_changes_fingerprint():
    changed = replace(
        DEFAULT_PARSER_CONFIG,
        max_paragraph_utf8_bytes=DEFAULT_PARSER_CONFIG.max_paragraph_utf8_bytes + 1,
    )
    assert _fp(changed) != _fp(DEFAULT_PARSER_CONFIG)


def test_default_parser_config_for_format_routes_pdf_to_its_own_config():
    assert default_parser_config_for_format("pdf") is DEFAULT_PDF_PARSER_CONFIG


def test_default_parser_config_for_format_routes_everything_else_to_the_shared_config():
    for source_format in ("epub", "text", "html", "docx"):
        assert default_parser_config_for_format(source_format) is DEFAULT_PARSER_CONFIG

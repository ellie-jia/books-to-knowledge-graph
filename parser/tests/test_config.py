from dataclasses import replace

from books_to_kg.config import DEFAULT_PARSER_CONFIG, parser_fingerprint


def test_fingerprint_is_deterministic():
    assert parser_fingerprint(DEFAULT_PARSER_CONFIG) == parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_fingerprint_shape():
    assert parser_fingerprint(DEFAULT_PARSER_CONFIG).startswith("parser_")
    assert len(parser_fingerprint(DEFAULT_PARSER_CONFIG)) == len("parser_") + 12


def test_threshold_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, min_paragraph_count=DEFAULT_PARSER_CONFIG.min_paragraph_count + 1)
    assert parser_fingerprint(changed) != parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_backend_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, extraction_backend="other")
    assert parser_fingerprint(changed) != parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_parser_fingerprint_pins_the_full_python_patch_version():
    """Parser 依赖 html.parser / ElementTree / zipfile，补丁版本可能改变解析行为。"""
    import sys

    from books_to_kg.config import fingerprint_payload

    expected = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    assert fingerprint_payload(DEFAULT_PARSER_CONFIG)["pythonVersion"] == expected


def test_eligibility_thresholds_are_explicit_not_implicit():
    # 规格 §8.2：阈值必须写入 config 并进入 fingerprint，不能是运行时隐式默认
    assert DEFAULT_PARSER_CONFIG.min_paragraph_count > 0
    assert DEFAULT_PARSER_CONFIG.min_body_character_count > 0
    assert 0 < DEFAULT_PARSER_CONFIG.min_nav_coverage_ratio <= 1

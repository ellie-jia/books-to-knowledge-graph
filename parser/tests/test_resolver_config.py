from dataclasses import replace

from books_to_kg.resolver.config import (
    DEFAULT_RESOLVER_CONFIG,
    normalize_for_matching,
    resolver_fingerprint,
)


def test_fingerprint_is_deterministic_and_shaped():
    value = resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    assert value == resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    assert value.startswith("resolver_")
    assert len(value) == len("resolver_") + 12


def test_every_config_field_changes_the_fingerprint():
    for field, value in (
        ("normalization_version", "other-v2"),
        ("candidate_report_version", "other-v2"),
        ("max_reported_candidates", 5),
    ):
        changed = replace(DEFAULT_RESOLVER_CONFIG, **{field: value})
        assert resolver_fingerprint(changed) != resolver_fingerprint(DEFAULT_RESOLVER_CONFIG), field


def test_fingerprint_tracks_unicode_data_version():
    """normalize_for_matching 用 NFKC，结果依赖 Unicode 数据版本。"""
    import unicodedata

    from books_to_kg.resolver.config import fingerprint_payload

    assert fingerprint_payload(DEFAULT_RESOLVER_CONFIG)["unicodedataVersion"] == unicodedata.unidata_version


def test_fingerprint_does_not_track_python_patch_version():
    """Option C 只用 hashing 与集合运算，没有版本敏感的 stdlib 行为。

    进 patch 版本会让每次 Python 补丁升级都产生无意义 lock diff，
    违反 §8.2「相同 Book Map 与 Book Package 不得产生无意义 lock diff」。
    """
    import sys

    from books_to_kg.resolver.config import fingerprint_payload

    # 断言取值本身，不做子串检查：3.12.12 的 micro 就是 "12"，
    # 而 "3.12" 本身包含 "12"，子串检查在这类版本上会假失败。
    payload = fingerprint_payload(DEFAULT_RESOLVER_CONFIG)
    assert payload["pythonVersion"] == f"{sys.version_info.major}.{sys.version_info.minor}"


def test_resolver_fingerprint_is_independent_of_parser_fingerprint():
    from books_to_kg.config import DEFAULT_PARSER_CONFIG, parser_fingerprint

    assert resolver_fingerprint(DEFAULT_RESOLVER_CONFIG) != parser_fingerprint(
        DEFAULT_PARSER_CONFIG, source_format="epub", parser_profile="epub-v1"
    )


def test_no_similarity_settings_in_v1():
    """相似度度量、阈值、tie epsilon 和长度预筛留到 P1。"""
    from dataclasses import fields

    names = {field.name for field in fields(DEFAULT_RESOLVER_CONFIG)}
    for absent in ("similarity_metric", "changed_threshold", "tie_epsilon", "length_ratio_prefilter"):
        assert absent not in names


def test_matching_normalization_is_looser_than_storage_normalization():
    assert normalize_for_matching("（甲）") == normalize_for_matching("(甲)")
    assert normalize_for_matching("Hello, World!") == normalize_for_matching("hello world")


def test_matching_normalization_is_idempotent():
    once = normalize_for_matching("甲、乙　丙。")
    assert normalize_for_matching(once) == once

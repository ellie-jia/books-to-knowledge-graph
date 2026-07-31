from tests.generate_golden import (
    FRACTIONAL_EXPONENT_DIR,
    GOLDEN_DIR,
    generate,
    generate_fractional_exponent,
)

CORE_FILES = ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json")


def test_golden_matches_current_parser_output(tmp_path):
    regenerated = tmp_path / "pkg"
    generate(regenerated, tmp_path)
    for name in CORE_FILES:
        assert (regenerated / name).read_bytes() == (GOLDEN_DIR / name).read_bytes(), (
            f"{name} 与 golden 不一致。若这是有意的解析行为变更，"
            f"请递增 PARSER_CODE_VERSION 并重新运行 tests/generate_golden.py。"
        )


def test_golden_is_committed():
    for name in CORE_FILES:
        assert (GOLDEN_DIR / name).is_file()


def test_lock_golden_is_committed_and_reproducible(tmp_path):
    from tests.generate_golden import LOCK_NAME, generate_lock

    regenerated = tmp_path / "pkg"
    regenerated.mkdir()
    generate_lock(regenerated, tmp_path)
    assert (regenerated / LOCK_NAME).read_bytes() == (GOLDEN_DIR / LOCK_NAME).read_bytes()


def test_fractional_exponent_descriptor_golden_is_reproducible(tmp_path):
    regenerated = tmp_path / "pkg"
    generate_fractional_exponent(regenerated, tmp_path)
    assert (regenerated / "manifest.json").read_bytes() == (
        FRACTIONAL_EXPONENT_DIR / "manifest.json"
    ).read_bytes()

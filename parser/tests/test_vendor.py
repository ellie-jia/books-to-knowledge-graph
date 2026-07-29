from pathlib import Path

VENDOR = Path(__file__).resolve().parents[1] / "books_to_kg" / "vendor"


def test_vendored_file_carries_attribution():
    head = (VENDOR / "sanitize.py").read_text(encoding="utf-8")[:400]
    assert "book-to-skill" in head
    assert "virgiliojr94" in head
    assert "MIT" in head


def test_sanitize_exposes_the_expected_signature():
    """实际函数是 sanitize_extracted_text(text) -> (text, removed_count)。"""
    from books_to_kg.vendor.sanitize import sanitize_extracted_text

    cleaned, removed = sanitize_extracted_text("正常文本")
    assert cleaned == "正常文本"
    assert removed == 0


def test_sanitize_removes_invisible_characters_and_counts_them():
    from books_to_kg.vendor.sanitize import sanitize_extracted_text

    cleaned, removed = sanitize_extracted_text("甲​乙")
    assert "​" not in cleaned
    assert removed >= 1


def test_dependencies_module_is_not_vendored():
    """它在 P0-B 没有消费者，且导入 book_to_skill.config，搬过来会直接坏掉。"""
    assert not (VENDOR / "dependencies.py").exists()


def test_license_file_exists():
    repo_root = Path(__file__).resolve().parents[2]
    assert (repo_root / "licenses" / "book-to-skill-LICENSE.md").is_file()

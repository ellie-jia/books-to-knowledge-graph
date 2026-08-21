import json
from pathlib import Path

import pytest

from books_to_kg.input_scanner import InputScanError, scan_inputs

REPO_ROOT = Path(__file__).resolve().parents[2]
SHARED_FIXTURE_PATH = REPO_ROOT / "fixtures" / "workflow" / "source-scan-cases.json"

EPUB_FIXTURE = b"placeholder epub bytes for scanner-level tests"
PDF_FIXTURE = b"%PDF-1.4 placeholder"


def _write(root: Path, relative_path: str) -> None:
    target = root / relative_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(EPUB_FIXTURE if target.suffix.lower() == ".epub" else PDF_FIXTURE)


def _load_shared_cases() -> list[dict]:
    payload = json.loads(SHARED_FIXTURE_PATH.read_text(encoding="utf-8"))
    return payload["cases"]


@pytest.mark.parametrize("case", _load_shared_cases(), ids=lambda case: case["name"])
def test_shared_fixture_cases_match_expected_expanded_paths(tmp_path: Path, case: dict) -> None:
    for relative_path in case["files"]:
        _write(tmp_path, relative_path)

    report = scan_inputs(case["expressions"], workspace=tmp_path)

    assert [entry.relative_path for entry in report.files] == case["expandedPaths"]


def test_scanner_reports_known_but_unsupported_formats(tmp_path: Path) -> None:
    (tmp_path / "ready.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "later.rtf").write_bytes(b"{\\rtf1 placeholder}")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert {f.relative_path: f.status for f in report.files} == {
        "ready.epub": "eligible_candidate",
        "later.rtf": "unsupported_format",
    }


def test_eligible_candidates_cover_the_first_batch_ready_formats(tmp_path: Path) -> None:
    (tmp_path / "a.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "b.pdf").write_bytes(PDF_FIXTURE)
    (tmp_path / "c.docx").write_bytes(b"placeholder docx bytes")
    (tmp_path / "d.html").write_bytes(b"<html></html>")
    (tmp_path / "e.md").write_bytes(b"# heading")
    (tmp_path / "f.rtf").write_bytes(b"{\\rtf1 placeholder}")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    statuses = {f.relative_path: f.status for f in report.files}
    assert statuses["a.epub"] == "eligible_candidate"
    assert statuses["b.pdf"] == "eligible_candidate"
    assert statuses["c.docx"] == "eligible_candidate"
    assert statuses["d.html"] == "eligible_candidate"
    assert statuses["e.md"] == "eligible_candidate"
    assert statuses["f.rtf"] == "unsupported_format"


def test_mobi_and_azw_family_are_recognized_but_not_eligible(tmp_path: Path) -> None:
    for name in ("a.mobi", "b.azw", "c.azw3"):
        (tmp_path / name).write_bytes(b"placeholder")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert {f.relative_path: f.status for f in report.files} == {
        "a.mobi": "unsupported_format",
        "b.azw": "unsupported_format",
        "c.azw3": "unsupported_format",
    }


def test_unrecognized_extensions_are_silently_excluded(tmp_path: Path) -> None:
    (tmp_path / "a.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "cover.jpg").write_bytes(b"\xff\xd8\xff")
    (tmp_path / "notes.gitkeep").write_bytes(b"")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert [f.relative_path for f in report.files] == ["a.epub"]


def test_source_inputs_preserve_original_order_and_dedupe_exact_duplicates(tmp_path: Path) -> None:
    (tmp_path / "a.epub").write_bytes(EPUB_FIXTURE)
    report = scan_inputs(["b/dir", "a.epub", "b/dir", "a.epub"], workspace=tmp_path)
    assert report.source_inputs == ("b/dir", "a.epub")


def test_records_are_sorted_by_codepoint_not_ascii_or_locale(tmp_path: Path) -> None:
    (tmp_path / "优势谈判.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "哈佛商学院谈判课.epub").write_bytes(EPUB_FIXTURE)
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert [f.relative_path for f in report.files] == ["优势谈判.epub", "哈佛商学院谈判课.epub"]


def test_rejects_a_relative_workspace(tmp_path: Path) -> None:
    with pytest.raises(InputScanError, match="绝对路径"):
        scan_inputs(["a.epub"], workspace=Path("relative"))


def test_each_scanned_file_carries_a_stable_hash_size_and_mtime(tmp_path: Path) -> None:
    (tmp_path / "a.epub").write_bytes(EPUB_FIXTURE)
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    [entry] = report.files
    assert entry.sha256.startswith("sha256:")
    assert entry.size == len(EPUB_FIXTURE)
    assert entry.mtime_ns > 0
    assert entry.extension == ".epub"


def test_rerunning_the_same_scan_produces_byte_identical_records(tmp_path: Path) -> None:
    (tmp_path / "a.epub").write_bytes(EPUB_FIXTURE)
    first = scan_inputs([str(tmp_path)], workspace=tmp_path)
    second = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert first == second


def test_rejects_an_expression_that_directly_targets_a_symlink(tmp_path: Path) -> None:
    real = tmp_path / "real.epub"
    real.write_bytes(EPUB_FIXTURE)
    link = tmp_path / "link.epub"
    link.symlink_to(real)
    with pytest.raises(InputScanError, match="symbolic link"):
        scan_inputs([str(link)], workspace=tmp_path)


def test_silently_skips_a_symlink_encountered_while_recursing_a_directory(tmp_path: Path) -> None:
    (tmp_path / "real.epub").write_bytes(EPUB_FIXTURE)
    (tmp_path / "link.epub").symlink_to(tmp_path / "real.epub")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert [f.relative_path for f in report.files] == ["real.epub"]


def test_a_directory_with_no_recognized_files_yields_an_empty_report(tmp_path: Path) -> None:
    (tmp_path / "readme.png").write_bytes(b"\x89PNG")
    report = scan_inputs([str(tmp_path)], workspace=tmp_path)
    assert report.files == ()

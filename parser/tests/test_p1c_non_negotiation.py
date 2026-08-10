from __future__ import annotations

import json
from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub, with_verdict
from tests.fixtures.p1c_non_negotiation import build_corpus


def _package_tree(root: Path) -> dict[str, bytes]:
    return {str(path.relative_to(root)): path.read_bytes() for path in sorted(root.rglob("*")) if path.is_file()}


def test_p1c_corpus_is_ready_complete_and_byte_deterministic(tmp_path: Path) -> None:
    first_sources = build_corpus(tmp_path / "sources-a")
    second_sources = build_corpus(tmp_path / "sources-b")
    assert {key: path.read_bytes() for key, path in first_sources.items()} == {key: path.read_bytes() for key, path in second_sources.items()}

    invariants = json.loads((Path(__file__).resolve().parents[2] / "fixtures/p1c/non-negotiation/expected-invariants.json").read_text(encoding="utf-8"))
    for book in invariants["books"]:
        package_a = tmp_path / "packages-a" / book["bookKey"]
        package_b = tmp_path / "packages-b" / book["bookKey"]
        result_a = parse_epub(first_sources[book["bookKey"]], book_key=book["bookKey"], config=DEFAULT_PARSER_CONFIG)
        result_b = parse_epub(second_sources[book["bookKey"]], book_key=book["bookKey"], config=DEFAULT_PARSER_CONFIG)
        verdict_a = evaluate_eligibility(result_a, DEFAULT_PARSER_CONFIG)
        verdict_b = evaluate_eligibility(result_b, DEFAULT_PARSER_CONFIG)
        result_a = with_verdict(result_a, verdict_a.status, verdict_a.reason)
        result_b = with_verdict(result_b, verdict_b.status, verdict_b.reason)
        assert result_a.traceability_status == "ready"
        assert result_b.traceability_status == "ready"
        assert len(result_a.chapters) == book["chapterCount"]
        assert len(result_a.anchors) >= book["minimumParagraphCount"]
        assert len(result_a.chapters) == len(result_b.chapters)
        write_book_package(package_a, result_a)
        write_book_package(package_b, result_b)
        assert _package_tree(package_a) == _package_tree(package_b)
        package_text = "\n".join(path.decode("utf-8") for path in _package_tree(package_a).values())
        assert all(term.lower() not in package_text.lower() for term in invariants["forbiddenTerms"])

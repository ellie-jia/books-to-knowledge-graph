"""Build the repository-authored P1-C non-negotiation EPUB corpus deterministically."""

from __future__ import annotations

import json
from pathlib import Path

from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

CORPUS_ROOT = Path(__file__).resolve().parents[3] / "fixtures" / "p1c" / "non-negotiation"


def load_book(book_key: str) -> dict:
    return json.loads((CORPUS_ROOT / f"{book_key}.json").read_text(encoding="utf-8"))


def build_book(book_key: str, destination: Path) -> Path:
    book = load_book(book_key)
    docs = []
    nav_points = []
    for chapter in book["chapters"]:
        href = f"text/{chapter['chapterKey']}.xhtml"
        paragraphs = tuple(
            f"{chapter['seed']} 第{index}次观察记录。" * 8
            for index in range(1, 17)
        )
        docs.append(FixtureDoc(href=href, title=chapter["title"], paragraphs=paragraphs))
        nav_points.append(NavPoint(label=chapter["title"], target=href))
    return build_epub(
        destination,
        docs=docs,
        nav_points=nav_points,
        title=book["title"],
        author=book["author"],
    )


def build_corpus(destination: Path) -> dict[str, Path]:
    return {book_key: build_book(book_key, destination / f"{book_key}.epub") for book_key in (
        "urban-balcony-gardening",
        "soil-ecosystems",
    )}

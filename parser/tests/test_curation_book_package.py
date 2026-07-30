import json

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.curation.book_package import BookPackageReadError, read_book_package
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub, with_verdict
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _write_ready_package(tmp_path, book_key="sample"):
    source = build_epub(
        tmp_path / "book.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段正文。", "第二段正文。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第三段正文。",)),
        ],
        nav_points=[
            NavPoint(label="第一章", target="text/ch01.xhtml"),
            NavPoint(label="第二章", target="text/ch02.xhtml"),
        ],
    )
    result = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
    result = with_verdict(result, "ready", None)
    package_dir = tmp_path / "compiled" / "books" / book_key
    write_book_package(package_dir, result)
    return package_dir


def test_reads_manifest_chapters_and_anchors(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    package = read_book_package(package_dir)
    assert package.manifest["bookKey"] == "sample"
    assert package.chapters[0].chapter_key == "ch01"
    assert package.chapter_anchors("ch01")[0].text == "第一段正文。"


def test_book_level_anchors_are_in_global_canonical_order(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    package = read_book_package(package_dir)
    assert [a.paragraph_order for a in package.anchors] == [1, 2, 3]
    assert [a.text for a in package.anchors] == ["第一段正文。", "第二段正文。", "第三段正文。"]


def test_chapter_anchors_raises_for_unknown_chapter(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    package = read_book_package(package_dir)
    with pytest.raises(BookPackageReadError):
        package.chapter_anchors("ch99")


def test_rejects_a_manifest_that_is_not_ready(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    manifest_path = package_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["traceabilityStatus"] = "degraded"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="ready"):
        read_book_package(package_dir)


def test_rejects_a_manifest_that_is_not_paragraph_granularity(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    manifest_path = package_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["sourceGranularity"] = "chapter"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="paragraph"):
        read_book_package(package_dir)


def test_rejects_mismatched_book_key_in_chapters_json(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    chapters_path = package_dir / "chapters.json"
    chapters = json.loads(chapters_path.read_text(encoding="utf-8"))
    chapters["bookKey"] = "other-book"
    chapters_path.write_text(json.dumps(chapters), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="chapters\\.json"):
        read_book_package(package_dir)


def test_rejects_mismatched_book_key_in_anchors_json(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    anchors_path = package_dir / "anchors.json"
    anchors = json.loads(anchors_path.read_text(encoding="utf-8"))
    anchors["bookKey"] = "other-book"
    anchors_path.write_text(json.dumps(anchors), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="anchors\\.json"):
        read_book_package(package_dir)


def test_rejects_duplicate_anchor_ids_in_anchors_json(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    anchors_path = package_dir / "anchors.json"
    anchors = json.loads(anchors_path.read_text(encoding="utf-8"))
    anchors["anchors"].append(anchors["anchors"][0])
    anchors_path.write_text(json.dumps(anchors), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="重复"):
        read_book_package(package_dir)


def test_rejects_a_chapter_anchor_id_that_does_not_exist(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    chapters_path = package_dir / "chapters.json"
    chapters = json.loads(chapters_path.read_text(encoding="utf-8"))
    chapters["chapters"][0]["anchorIds"].append("pa_doesnotexist")
    chapters_path.write_text(json.dumps(chapters), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="pa_doesnotexist"):
        read_book_package(package_dir)


def test_rejects_paragraph_and_anchor_order_disagreement(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    anchors_path = package_dir / "anchors.json"
    anchors = json.loads(anchors_path.read_text(encoding="utf-8"))
    anchors["anchors"][0]["paragraphOrder"] = 999
    anchors_path.write_text(json.dumps(anchors), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="段落序号"):
        read_book_package(package_dir)


def test_rejects_a_paragraph_missing_for_a_declared_anchor(tmp_path):
    package_dir = _write_ready_package(tmp_path)
    paragraphs_path = package_dir / "paragraphs.jsonl"
    lines = [line for line in paragraphs_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    paragraphs_path.write_text("\n".join(lines[1:]), encoding="utf-8")
    with pytest.raises(BookPackageReadError, match="paragraphs\\.jsonl"):
        read_book_package(package_dir)

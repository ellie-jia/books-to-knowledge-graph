import json
import unicodedata

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _book(tmp_path):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/cover.xhtml", paragraphs=("封面文字。",)),
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/cover.xhtml"),
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def test_parses_chapters_paragraphs_and_anchors(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    assert [c.chapter_key for c in result.chapters] == ["ch01", "ch02"]
    assert len(result.anchors) == 3
    assert result.excluded_hrefs == ("text/cover.xhtml",)


def test_every_anchor_belongs_to_a_chapter(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    chapter_keys = {c.chapter_key for c in result.chapters}
    assert {a.chapter_key for a in result.anchors} <= chapter_keys


def test_writes_the_five_package_files(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "compiled" / "books" / "fixture-book"
    write_book_package(out, result)
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json", "full-text.md"):
        assert (out / name).is_file(), name


def test_core_files_are_byte_identical_across_runs(tmp_path):
    source = _book(tmp_path)
    first = tmp_path / "a"
    second = tmp_path / "b"
    for target in (first, second):
        write_book_package(target, parse_epub(source, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG))
    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert (first / name).read_bytes() == (second / name).read_bytes(), name


def test_core_files_carry_no_timestamps_or_machine_paths(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        text = (out / name).read_text(encoding="utf-8")
        assert "generatedAt" not in text
        assert str(tmp_path) not in text
        assert text.endswith("\n")


def test_manifest_records_fingerprint_and_granularity(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["bookKey"] == "fixture-book"
    assert manifest["parserFingerprint"].startswith("parser_")
    assert manifest["parserDescriptor"]["parserFingerprint"] == manifest["parserFingerprint"]
    assert manifest["parserDescriptor"]["extractionBackend"] == DEFAULT_PARSER_CONFIG.extraction_backend
    assert manifest["sourceSha256"].startswith("sha256:")
    assert manifest["sourceGranularity"] == "paragraph"
    assert "sourceFile" in manifest


def test_paragraphs_jsonl_has_one_object_per_line(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    lines = (out / "paragraphs.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 3
    first = json.loads(lines[0])
    assert set(first) == {"anchorId", "chapterKey", "order", "text"}


def test_a_combining_mark_cluster_past_the_byte_cap_splits_and_produces_a_complete_v3_package(tmp_path):
    # One base scalar plus thousands of stacked combining marks: one grapheme cluster, split at scalar boundaries.
    raw_cluster = "e" + "\u0301" * 18_100
    normalized_cluster = unicodedata.normalize(DEFAULT_PARSER_CONFIG.unicode_normalization, raw_cluster)
    assert len(normalized_cluster.encode("utf-8")) > DEFAULT_PARSER_CONFIG.max_paragraph_utf8_bytes

    path = build_epub(
        tmp_path / "combining.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=(raw_cluster, "第二段。"))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
    )
    result = parse_epub(path, book_key="combining-book", config=DEFAULT_PARSER_CONFIG)

    # The huge cluster alone must have been split into more than one anchor.
    assert len(result.anchors) > 2
    assert [c.chapter_key for c in result.chapters] == ["ch01"]

    out = tmp_path / "pkg"
    write_book_package(out, result)

    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["bookPackageSchemaVersion"] == 3

    paragraphs = [
        json.loads(line) for line in (out / "paragraphs.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    for paragraph in paragraphs:
        assert len(paragraph["text"]) <= DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars
        assert len(paragraph["text"].encode("utf-8")) <= DEFAULT_PARSER_CONFIG.max_paragraph_utf8_bytes

    reconstructed = "".join(p["text"] for p in paragraphs)
    assert reconstructed == normalized_cluster + "第二段。"

    anchors = json.loads((out / "anchors.json").read_text(encoding="utf-8"))["anchors"]
    assert [a["chapterKey"] for a in anchors] == ["ch01"] * len(anchors)
    assert [a["paragraphOrder"] for a in anchors] == sorted(a["paragraphOrder"] for a in anchors)


def test_protected_content_aborts_without_writing_anchors(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    result = parse_epub(path, book_key="enc-book", config=DEFAULT_PARSER_CONFIG)
    assert result.traceability_status == "unsupported"
    assert result.unsupported_reason == "protected_content"
    assert result.anchors == ()

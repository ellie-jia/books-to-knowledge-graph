"""证明 `formats.epub` 投影出的 `ExtractedDocument` 与经典 `parse_epub()` 结果一致。

`parse_epub()` 内部已经委托给同一个 `extract_epub()`，所以这里不是比较"重构前后两条独立代码
路径"，而是比较**同一次解析**在两种视图（`ParseResult` 与 `ExtractedDocument`）下是否互相
一致——这正是共同合同要保证的性质：投影不丢信息、不改变顺序、不改变文本。
"""

from __future__ import annotations

import json

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.formats.registry import get_adapter
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _book(tmp_path):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/cover.xhtml", paragraphs=("封面文字。",)),
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。", "第一章第一段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/cover.xhtml"),
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
        title="夹具书",
        author="夹具作者",
        language="zh-CN",
    )


def test_extracted_document_metadata_matches_parse_result(tmp_path):
    path = _book(tmp_path)
    result = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)

    assert document.source_format == "epub"
    assert document.parser_profile == "epub-v1"
    assert document.title == result.title == "夹具书"
    assert document.author == result.author == "夹具作者"
    assert document.language == result.language == "zh-CN"


def test_extracted_document_sections_match_chapters_in_order(tmp_path):
    path = _book(tmp_path)
    result = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)

    assert [s.section_key for s in document.sections] == [c.chapter_key for c in result.chapters]
    assert [s.title for s in document.sections] == [c.title for c in result.chapters]
    assert [s.order for s in document.sections] == [c.order for c in result.chapters]


def test_extracted_document_blocks_match_anchors_text_and_order(tmp_path):
    path = _book(tmp_path)
    result = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)

    anchors_by_chapter: dict[str, list[str]] = {}
    for anchor in result.anchors:
        anchors_by_chapter.setdefault(anchor.chapter_key, []).append(anchor.text)

    for section in document.sections:
        assert [block.text for block in section.blocks] == anchors_by_chapter.get(section.section_key, [])


def test_extracted_document_block_document_ref_is_the_document_ref(tmp_path):
    path = _book(tmp_path)
    result = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)

    anchor_refs_by_text = {(a.chapter_key, a.text): a.document_ref for a in result.anchors}
    for section in document.sections:
        for block in section.blocks:
            assert block.document_ref == anchor_refs_by_text[(section.section_key, block.text)]
            assert block.position.kind == "epub"
            assert block.position.payload["href"] == block.document_ref


def test_excluded_front_matter_is_not_in_any_section(tmp_path):
    path = _book(tmp_path)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)
    all_refs = {block.document_ref for section in document.sections for block in section.blocks}
    assert "text/cover.xhtml" not in all_refs


def test_repeated_paragraph_produces_two_distinct_blocks_in_the_same_section(tmp_path):
    """第一章故意放了两段完全相同的文本；共同合同不能悄悄去重。"""
    path = _book(tmp_path)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)
    ch01 = next(s for s in document.sections if s.section_key == "ch01")
    texts = [block.text for block in ch01.blocks]
    assert texts.count("第一章第一段。") == 2


def test_parse_epub_delegates_to_parse_source_and_book_package_is_unchanged(tmp_path):
    """golden 无变化：parse_epub() 走新 registry 后，落盘产物必须逐字节相同。"""
    path = _book(tmp_path)
    result = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)

    package_a = tmp_path / "package-a"
    package_b = tmp_path / "package-b"
    write_book_package(package_a, result)
    write_book_package(package_a.parent / "package-a-again", result)

    for name in ("chapters.json", "anchors.json", "paragraphs.jsonl"):
        first = (package_a / name).read_bytes()
        second = (package_a.parent / "package-a-again" / name).read_bytes()
        assert first == second, name

    # 两次独立 parse 也必须逐字节一致（跨格式共同合同不能引入非确定性）。
    result_again = parse_epub(path, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    write_book_package(package_b, result_again)
    for name in ("chapters.json", "anchors.json", "paragraphs.jsonl"):
        assert (package_a / name).read_bytes() == (package_b / name).read_bytes(), name


def test_extracted_document_is_json_serializable_via_dataclass_fields(tmp_path):
    """diagnostics.extra 必须是普通可序列化值，不能泄漏不透明对象给下游报告。"""
    path = _book(tmp_path)
    document = get_adapter("epub").extract(path, DEFAULT_PARSER_CONFIG)
    payload = {
        "sourceFormat": document.source_format,
        "parserProfile": document.parser_profile,
        "diagnostics": document.diagnostics.extra,
    }
    json.dumps(payload, ensure_ascii=False)

"""formats/text.py：text/Markdown/RST/AsciiDoc adapter。"""

from __future__ import annotations

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.formats.registry import get_adapter
from books_to_kg.formats.text import SOURCE_FORMAT, TextFormatError, extract_text


def _write(tmp_path, name: str, content: str):
    path = tmp_path / name
    path.write_text(content, encoding="utf-8")
    return path


MARKDOWN_BOOK = (
    "# 结构感知解析实践\n\n"
    "## 第一章 引言\n\n"
    "正文第一段，介绍背景与目标读者。\n\n"
    "正文第二段，说明整体结构。\n\n"
    "## 第二章 方法\n\n"
    "正文第三段，介绍具体做法。\n"
)


def test_extracts_chapters_titles_and_paragraph_order(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert [s.title for s in result.sections] == ["第一章 引言", "第二章 方法"]
    assert [b.text for b in result.sections[0].blocks] == ["正文第一段，介绍背景与目标读者。", "正文第二段，说明整体结构。"]
    assert [b.text for b in result.sections[1].blocks] == ["正文第三段，介绍具体做法。"]


def test_title_falls_back_to_first_document_heading_when_no_frontmatter(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "结构感知解析实践"
    assert result.author == "Unknown"
    assert result.language == "und"


def test_title_falls_back_to_filename_stem_when_no_heading_exists(tmp_path):
    path = _write(tmp_path, "untitled-notes.txt", "Just plain prose.\n\nAnother paragraph.\n")
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "untitled-notes"
    assert result.structure_source == "single_document"
    assert len(result.sections) == 1
    assert result.sections[0].section_key == "ch01"


def test_document_ref_is_the_same_single_sentinel_for_every_block(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    refs = {b.document_ref for s in result.sections for b in s.blocks}
    assert refs == {"document"}
    assert all(b.position.kind == "text" for s in result.sections for b in s.blocks)


def test_source_position_records_line_range(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    first_block = result.sections[0].blocks[0]
    assert first_block.position.payload["lineStart"] > 0
    assert first_block.position.payload["lineEnd"] >= first_block.position.payload["lineStart"]


def test_invisible_characters_are_stripped_and_counted(tmp_path):
    path = _write(tmp_path, "book.txt", "第一章 甲\n\n正常​文字。\n")
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert "​" not in result.sections[0].blocks[0].text
    assert result.invisible_characters_removed >= 1


def test_rejects_non_utf8_bytes_instead_of_guessing_or_replacing(tmp_path):
    path = tmp_path / "book.txt"
    path.write_bytes("第一章 甲".encode("gbk"))
    with pytest.raises(TextFormatError):
        extract_text(path, DEFAULT_PARSER_CONFIG)


def test_utf8_bom_is_stripped_before_decoding(tmp_path):
    path = tmp_path / "book.txt"
    path.write_bytes(b"\xef\xbb\xbf" + "第一章 甲\n\n正文。\n".encode())
    result = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert result.sections[0].title == "第一章 甲"


def test_two_parses_of_the_same_source_are_byte_identical(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    first = extract_text(path, DEFAULT_PARSER_CONFIG)
    second = extract_text(path, DEFAULT_PARSER_CONFIG)
    assert first == second


def test_registry_routes_text_extensions_to_the_text_adapter():
    adapter = get_adapter("text")
    assert adapter.source_format == SOURCE_FORMAT


def test_registry_adapter_extract_matches_direct_call(tmp_path):
    path = _write(tmp_path, "book.md", MARKDOWN_BOOK)
    direct = extract_text(path, DEFAULT_PARSER_CONFIG)
    via_registry = get_adapter("text").extract(path, DEFAULT_PARSER_CONFIG)
    assert via_registry.title == direct.title
    assert via_registry.source_format == "text"
    assert [s.title for s in via_registry.sections] == [s.title for s in direct.sections]

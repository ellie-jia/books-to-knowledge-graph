"""structure/headings.py 与 structure/sections.py：跨标记语法与多语言编号标题边界。"""

from __future__ import annotations

from books_to_kg.structure.headings import detect_headings
from books_to_kg.structure.sections import build_sections, infer_chapter_level


def _lines(text: str) -> tuple[str, ...]:
    return tuple(text.split("\n"))


def test_atx_headings_are_detected_with_level():
    result = detect_headings(_lines("# Title\n\n## Sub\n\ntext\n"), ".md")
    assert [(h.level, h.title, h.kind) for h in result] == [(1, "Title", "atx"), (2, "Sub", "atx")]


def test_setext_h1_and_h2_are_detected():
    result = detect_headings(_lines("Title\n=====\n\nSub\n---\n\ntext\n"), ".md")
    assert [(h.level, h.title, h.kind) for h in result] == [(1, "Title", "setext"), (2, "Sub", "setext")]


def test_rst_underline_levels_are_assigned_by_first_occurrence():
    text = "Book\n====\n\nChap One\n--------\n\nbody\n\nChap Two\n--------\n\nbody2\n"
    result = detect_headings(_lines(text), ".rst")
    assert [(h.level, h.title) for h in result] == [(1, "Book"), (2, "Chap One"), (2, "Chap Two")]


def test_asciidoc_headings_use_equals_prefix_depth():
    text = "= Book\n\n== Chap One\n\nbody\n\n== Chap Two\n\nbody2\n"
    result = detect_headings(_lines(text), ".adoc")
    assert [(h.level, h.title) for h in result] == [(1, "Book"), (2, "Chap One"), (2, "Chap Two")]


def test_chinese_numbered_chapters_are_detected_in_plain_text():
    text = "第一章 引言\n\n正文。\n\n第二十三章 结论\n\n正文2。\n"
    result = detect_headings(_lines(text), ".txt")
    assert [h.title for h in result] == ["第一章 引言", "第二十三章 结论"]


def test_korean_numbered_chapters_are_detected():
    result = detect_headings(_lines("제1장 서론\n\n본문\n\n제2장 방법\n\n본문2\n"), ".txt")
    assert [h.title for h in result] == ["제1장 서론", "제2장 방법"]


def test_thai_numbered_chapters_are_detected():
    result = detect_headings(_lines("บทที่ 1 บทนำ\n\nเนื้อหา\n\nบทที่ 2 วิธีการ\n\nเนื้อหา2\n"), ".txt")
    assert [h.title for h in result] == ["บทที่ 1 บทนำ", "บทที่ 2 วิธีการ"]


def test_persian_numbered_chapters_are_detected():
    result = detect_headings(_lines("فصل 1 مقدمه\n\nمتن\n\nفصل 2 روش\n\nمتن2\n"), ".txt")
    assert [h.title for h in result] == ["فصل 1 مقدمه", "فصل 2 روش"]


def test_bare_roman_numeral_chapter_heading_is_detected():
    result = detect_headings(_lines("IV. The Turning Point\n\nSome body text.\n"), ".txt")
    assert [h.title for h in result] == ["IV. The Turning Point"]


def test_english_chapter_and_part_keywords_are_detected():
    result = detect_headings(_lines("Part 1\n\nintro\n\nChapter 2\n\nbody\n"), ".txt")
    assert [h.title for h in result] == ["Part 1", "Chapter 2"]


def test_mid_sentence_chapter_mention_is_not_a_false_positive():
    """"第 3 章提到……" 这类长段落不能被误判为标题：必须整行够短。"""
    long_line = "第3章提到" + "这句话很长很长，用来确保整行长度超过标题候选的上限。" * 3
    text = f"第一章 引言\n\n{long_line}\n\n第二章 结论\n\n正文。\n"
    result = detect_headings(_lines(text), ".txt")
    assert [h.title for h in result] == ["第一章 引言", "第二章 结论"]


def test_numbered_list_items_are_not_mistaken_for_headings():
    result = detect_headings(_lines("1. First step\n2. Second step\n3. Third step\n"), ".txt")
    assert result == []


def test_heading_like_text_inside_a_fenced_code_block_is_excluded():
    text = "```\nChapter 1 fake heading inside code\n```\n\nChapter 1 Real\n\nBody.\n"
    result = detect_headings(_lines(text), ".md")
    assert [h.title for h in result] == ["Chapter 1 Real"]


def test_duplicate_chapter_titles_both_become_separate_boundaries():
    text = "Chapter 1 Same Title\n\nBody a.\n\nChapter 1 Same Title\n\nBody b.\n"
    result = detect_headings(_lines(text), ".txt")
    assert len(result) == 2
    assert result[0].title == result[1].title
    assert result[0].line_index != result[1].line_index


def test_no_heading_document_detects_nothing():
    result = detect_headings(_lines("Just plain prose.\n\nAnother paragraph.\n"), ".txt")
    assert result == []


def test_infer_chapter_level_prefers_the_more_frequent_deeper_level():
    text = "# Book Title\n\n## Chapter 1\n\nbody\n\n## Chapter 2\n\nbody2\n"
    headings = detect_headings(_lines(text), ".md")
    assert infer_chapter_level(headings) == 2


def test_build_sections_folds_a_lone_shallower_heading_as_a_container():
    text = "# Book Title\n\n## Chapter 1\n\nbody one\n\n## Chapter 2\n\nbody two\n"
    lines = _lines(text)
    headings = detect_headings(lines, ".md")
    sections = build_sections(lines, headings)
    assert [s.title for s in sections] == ["Chapter 1", "Chapter 2"]
    assert [p.text for p in sections[0].paragraphs] == ["body one"]
    assert [p.text for p in sections[1].paragraphs] == ["body two"]


def test_build_sections_with_no_headings_returns_a_single_untitled_section():
    text = "Just plain prose.\n\nAnother paragraph.\n"
    lines = _lines(text)
    sections = build_sections(lines, [])
    assert len(sections) == 1
    assert sections[0].section_key == "ch01"
    assert [p.text for p in sections[0].paragraphs] == ["Just plain prose.", "Another paragraph."]


def test_multiline_paragraph_is_joined_and_line_range_is_correct():
    text = "## Chapter\n\nLine one\nline two continues\n\nSeparate paragraph.\n"
    lines = _lines(text)
    headings = detect_headings(lines, ".md")
    sections = build_sections(lines, headings)
    paragraphs = sections[0].paragraphs
    assert paragraphs[0].text == "Line one\nline two continues"
    assert (paragraphs[0].line_start, paragraphs[0].line_end) == (3, 4)
    assert paragraphs[1].text == "Separate paragraph."

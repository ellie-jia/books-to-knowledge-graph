"""formats/docx.py：stdlib zipfile/ElementTree OOXML adapter。"""

from __future__ import annotations

import zipfile

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.formats.docx import extract_docx
from books_to_kg.formats.registry import get_adapter

_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    "</Types>"
)
_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
    'Target="word/document.xml"/>'
    "</Relationships>"
)
_STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>'
    "</w:styles>"
)


def _document_xml(body_xml: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body_xml}<w:sectPr/></w:body>"
        "</w:document>"
    )


def _core_xml(*, title: str | None = "Test Book", author: str | None = "Test Author", language: str | None = "en") -> str:
    parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>']
    parts.append(
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/">'
    )
    if title is not None:
        parts.append(f"<dc:title>{title}</dc:title>")
    if author is not None:
        parts.append(f"<dc:creator>{author}</dc:creator>")
    if language is not None:
        parts.append(f"<dc:language>{language}</dc:language>")
    parts.append("</cp:coreProperties>")
    return "".join(parts)


def _p(text: str, style: str | None = None) -> str:
    p_pr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f'<w:p>{p_pr}<w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'


def build_docx(
    tmp_path,
    body_xml: str,
    *,
    name: str = "book.docx",
    core_xml: str | None = None,
    styles_xml: str | None = _STYLES,
    include_core: bool = True,
    extra_entries: dict[str, bytes] | None = None,
):
    path = tmp_path / name
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("word/document.xml", _document_xml(body_xml))
        if styles_xml is not None:
            zf.writestr("word/styles.xml", styles_xml)
        if include_core:
            zf.writestr("docProps/core.xml", core_xml if core_xml is not None else _core_xml())
        for entry_name, data in (extra_entries or {}).items():
            zf.writestr(entry_name, data)
    return path


def test_heading_styles_form_chapter_boundaries(tmp_path):
    body = (
        _p("Book Title", style="Heading1")
        + _p("Chapter One", style="Heading2")
        + _p("Body one.")
        + _p("Chapter Two", style="Heading2")
        + _p("Body two.")
    )
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert [s.title for s in result.sections] == ["Chapter One", "Chapter Two"]
    assert [b.text for b in result.sections[0].blocks] == ["Body one."]
    assert [b.text for b in result.sections[1].blocks] == ["Body two."]


def test_body_and_table_blocks_preserve_real_document_order(tmp_path):
    table = (
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>"
        f"<w:tr><w:tc>{_p('R1C1')}</w:tc><w:tc>{_p('R1C2')}</w:tc></w:tr>"
        f"<w:tr><w:tc>{_p('R2C1')}</w:tc><w:tc>{_p('R2C2')}</w:tc></w:tr>"
        "</w:tbl>"
    )
    body = _p("Chapter", style="Heading1") + _p("Before table.") + table + _p("After table.")
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    texts = [b.text for b in result.sections[0].blocks]
    assert texts == ["Before table.", "R1C1", "R1C2", "R2C1", "R2C2", "After table."]


def test_table_cell_paragraphs_record_a_tableCell_position(tmp_path):
    table = (
        "<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid>"
        f"<w:tr><w:tc>{_p('cell text')}</w:tc></w:tr>"
        "</w:tbl>"
    )
    body = _p("Chapter", style="Heading1") + table
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    block = result.sections[0].blocks[0]
    assert block.text == "cell text"
    assert block.position.kind == "docx"
    assert block.position.payload["tableCell"] == "r1c1"
    assert block.position.payload["part"] == "word/document.xml"


def test_merged_cell_is_extracted_once_without_duplication(tmp_path):
    """`w:gridSpan` 横向合并：合并后的单元格只在 XML 里出现一次 `<w:tc>`，不需要特判。"""
    table = (
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>"
        "<w:tr><w:tc><w:tcPr><w:gridSpan w:val=\"2\"/></w:tcPr>"
        f"{_p('merged header')}</w:tc></w:tr>"
        f"<w:tr><w:tc>{_p('R2C1')}</w:tc><w:tc>{_p('R2C2')}</w:tc></w:tr>"
        "</w:tbl>"
    )
    body = _p("Chapter", style="Heading1") + table
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    texts = [b.text for b in result.sections[0].blocks]
    assert texts == ["merged header", "R2C1", "R2C2"]


def test_vertically_merged_continuation_cell_produces_no_extra_block(tmp_path):
    """`w:vMerge` 续格没有 `<w:t>`，最短段落字符数门槛自然把它挡在外面。"""
    table = (
        "<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid>"
        f"<w:tr><w:tc><w:tcPr><w:vMerge w:val=\"restart\"/></w:tcPr>{_p('spans two rows')}</w:tc></w:tr>"
        '<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr>'
        "</w:tbl>"
    )
    body = _p("Chapter", style="Heading1") + table
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    texts = [b.text for b in result.sections[0].blocks]
    assert texts == ["spans two rows"]


def test_content_control_wrapped_paragraph_is_transparently_extracted(tmp_path):
    body = _p("Chapter", style="Heading1") + (
        "<w:sdt><w:sdtPr/><w:sdtContent>" + _p("inside a content control") + "</w:sdtContent></w:sdt>"
    )
    path = build_docx(tmp_path, body)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert [b.text for b in result.sections[0].blocks] == ["inside a content control"]


def test_explicit_metadata_is_used_when_present(tmp_path):
    body = _p("Chapter", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body, core_xml=_core_xml(title="Explicit Title", author="Explicit Author", language="zh-CN"))
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "Explicit Title"
    assert result.author == "Explicit Author"
    assert result.language == "zh-CN"


def test_missing_author_falls_back_to_unknown(tmp_path):
    body = _p("Chapter", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body, core_xml=_core_xml(author=None))
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert result.author == "Unknown"


def test_illegal_language_falls_back_to_und(tmp_path):
    body = _p("Chapter", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body, core_xml=_core_xml(language="zzzz-not-a-real-tag"))
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert result.language == "und"


def test_missing_core_xml_falls_back_to_title_from_first_heading(tmp_path):
    body = _p("Fallback Title", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body, include_core=False)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert result.title == "Fallback Title"
    assert result.author == "Unknown"
    assert result.language == "und"


def test_no_heading_document_is_a_single_section(tmp_path):
    body = _p("Just a plain paragraph, no headings at all.")
    path = build_docx(tmp_path, body, name="untitled-notes.docx", include_core=False)
    result = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert result.structure_source == "single_document"
    assert len(result.sections) == 1
    assert result.title == "untitled-notes"


def test_two_parses_of_the_same_source_are_byte_identical(tmp_path):
    body = _p("Chapter", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body)
    first = extract_docx(path, DEFAULT_PARSER_CONFIG)
    second = extract_docx(path, DEFAULT_PARSER_CONFIG)
    assert first == second


def test_registry_routes_docx_to_the_docx_adapter():
    adapter = get_adapter("docx")
    assert adapter.source_format == "docx"


def test_registry_adapter_extract_matches_direct_call(tmp_path):
    body = _p("Chapter", style="Heading1") + _p("Body.")
    path = build_docx(tmp_path, body)
    direct = extract_docx(path, DEFAULT_PARSER_CONFIG)
    via_registry = get_adapter("docx").extract(path, DEFAULT_PARSER_CONFIG)
    assert via_registry.title == direct.title
    assert [s.title for s in via_registry.sections] == [s.title for s in direct.sections]

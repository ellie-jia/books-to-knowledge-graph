"""formats/pdf.py：pypdf 是唯一 pinned backend；章节边界只来自大纲，不猜字体。"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures.build_multiformat_fixtures import MinimalPdfWriter, _pdf_unicode_string  # noqa: E402

from books_to_kg.formats.pdf import extract_pdf
from books_to_kg.formats.registry import get_adapter

PAGE_WIDTH = 612
PAGE_HEIGHT = 792
MARGIN = 54
LEADING = 13


def _content_stream(lines: list[str]) -> bytes:
    y = PAGE_HEIGHT - MARGIN
    parts = [b"BT", b"/F1 10 Tf"]
    for line in lines:
        parts.append(f"1 0 0 1 {MARGIN} {y} Tm".encode("ascii"))
        parts.append(b"(" + line.encode("ascii") + b") Tj")
        y -= LEADING
    parts.append(b"ET")
    return b"\n".join(parts)


def _build_pdf(
    tmp_path,
    pages: list[list[str]],
    *,
    name: str = "book.pdf",
    outline: list[tuple[str, int]] | None = None,  # (title, 0-based page index)
    title_zh: str | None = None,
    author: str | None = None,
) -> Path:
    writer = MinimalPdfWriter()
    font_id = writer.reserve()
    writer.add(font_id, b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

    pages_root_id = writer.reserve()
    page_ids = [writer.reserve() for _ in pages]
    content_ids = [writer.reserve() for _ in pages]
    for page_id, content_id, lines in zip(page_ids, content_ids, pages, strict=True):
        stream_bytes = _content_stream(lines)
        writer.add(content_id, f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii") + stream_bytes + b"\nendstream")
        writer.add(
            page_id,
            (
                f"<< /Type /Page /Parent {pages_root_id} 0 R /Resources << /Font << /F1 {font_id} 0 R >> >> "
                f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] /Contents {content_id} 0 R >>"
            ).encode("ascii"),
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    writer.add(pages_root_id, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii"))

    catalog_id = writer.reserve()
    outline_root_id: int | None = None
    if outline:
        outline_root_id = writer.reserve()
        item_ids = [writer.reserve() for _ in outline]
        for i, (title, page_index) in enumerate(outline):
            entry = b"<< /Title " + _pdf_unicode_string(title)
            entry += f" /Parent {outline_root_id} 0 R".encode("ascii")
            if i > 0:
                entry += f" /Prev {item_ids[i - 1]} 0 R".encode("ascii")
            if i < len(outline) - 1:
                entry += f" /Next {item_ids[i + 1]} 0 R".encode("ascii")
            entry += f" /Dest [{page_ids[page_index]} 0 R /Fit]".encode("ascii")
            entry += b" >>"
            writer.add(item_ids[i], entry)
        writer.add(
            outline_root_id,
            f"<< /Type /Outlines /First {item_ids[0]} 0 R /Last {item_ids[-1]} 0 R /Count {len(item_ids)} >>".encode("ascii"),
        )

    info_id: int | None = None
    if title_zh is not None or author is not None:
        info_id = writer.reserve()
        body = b"<<"
        if title_zh is not None:
            body += b" /Title " + _pdf_unicode_string(title_zh)
        if author is not None:
            body += b" /Author " + _pdf_unicode_string(author)
        body += b" >>"
        writer.add(info_id, body)

    catalog_body = f"<< /Type /Catalog /Pages {pages_root_id} 0 R"
    if outline_root_id is not None:
        catalog_body += f" /Outlines {outline_root_id} 0 R"
    catalog_body += " >>"
    writer.add(catalog_id, catalog_body.encode("ascii"))

    path = tmp_path / name
    writer.write(path, root_id=catalog_id, info_id=info_id)
    return path


def _blank_page_pdf(tmp_path, page_count: int, name: str = "blank.pdf") -> Path:
    """无任何文本展示算子的页面——用于 ocr_required 与预算类测试。"""
    writer = MinimalPdfWriter()
    pages_root_id = writer.reserve()
    page_ids = [writer.reserve() for _ in range(page_count)]
    content_ids = [writer.reserve() for _ in range(page_count)]
    rect = b"1 0 0 rg 0 0 10 10 re f"
    for page_id, content_id in zip(page_ids, content_ids, strict=True):
        writer.add(content_id, f"<< /Length {len(rect)} >>\nstream\n".encode("ascii") + rect + b"\nendstream")
        writer.add(
            page_id,
            (
                f"<< /Type /Page /Parent {pages_root_id} 0 R /Resources << >> "
                f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] /Contents {content_id} 0 R >>"
            ).encode("ascii"),
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    writer.add(pages_root_id, f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode("ascii"))
    catalog_id = writer.reserve()
    writer.add(catalog_id, f"<< /Type /Catalog /Pages {pages_root_id} 0 R >>".encode("ascii"))
    path = tmp_path / name
    writer.write(path, root_id=catalog_id, info_id=None)
    return path


def test_page_order_and_document_ref_pattern(tmp_path):
    path = _build_pdf(tmp_path, [["Page one paragraph."], ["Page two paragraph."], ["Page three paragraph."]])
    result = extract_pdf(path)
    assert result.unsupported_reason is None
    assert result.page_count == 3
    all_blocks = [b for s in result.sections for b in s.blocks]
    assert [b.document_ref for b in all_blocks] == ["page/000001", "page/000002", "page/000003"]
    assert [b.text for b in all_blocks] == ["Page one paragraph.", "Page two paragraph.", "Page three paragraph."]


def test_outline_maps_to_chapter_boundaries(tmp_path):
    pages = [["Ch1 body."], ["Ch2 body."], ["Ch2 body page 2."]]
    path = _build_pdf(tmp_path, pages, outline=[("Chapter One", 0), ("Chapter Two", 1)])
    result = extract_pdf(path)
    assert result.structure_source == "outline"
    assert [s.title for s in result.sections] == ["Chapter One", "Chapter Two"]
    assert [b.text for b in result.sections[0].blocks] == ["Ch1 body."]
    assert [b.text for b in result.sections[1].blocks] == ["Ch2 body.", "Ch2 body page 2."]


def test_no_outline_falls_back_to_single_document_not_font_heuristics(tmp_path):
    path = _build_pdf(tmp_path, [["Some text."], ["More text."]])
    result = extract_pdf(path)
    assert result.structure_source == "single_document"
    assert len(result.sections) == 1
    assert result.sections[0].section_key == "ch01"


def test_page_local_block_index_and_page_number_are_recorded(tmp_path):
    path = _build_pdf(tmp_path, [["First para.", "", "Second para."]])
    result = extract_pdf(path)
    blocks = result.sections[0].blocks
    assert [b.position.payload["pageNumber"] for b in blocks] == [1, 1]
    assert [b.position.payload["blockIndex"] for b in blocks] == [0, 1]
    assert all(b.position.kind == "pdf" for b in blocks)


def test_paragraph_reconstruction_uses_line_spacing_not_line_ending_punctuation(tmp_path):
    """两个自然段之间的额外空行行距必须被识别为分段点，即便句子在换行处被切断。"""
    path = _build_pdf(
        tmp_path,
        [[
            "This sentence wraps across two",
            "lines without ending in punctuation",
            "",
            "A second paragraph starts here and",
            "also spans two lines of its own.",
        ]],
    )
    result = extract_pdf(path)
    texts = [b.text for b in result.sections[0].blocks]
    assert texts == [
        "This sentence wraps across two lines without ending in punctuation",
        "A second paragraph starts here and also spans two lines of its own.",
    ]


def test_empty_text_layer_is_ocr_required(tmp_path):
    path = _blank_page_pdf(tmp_path, 3)
    result = extract_pdf(path)
    assert result.unsupported_reason == "ocr_required"
    assert result.page_count == 3
    assert result.sections == ()


def test_duplicate_paragraph_text_on_the_same_page_is_not_collapsed(tmp_path):
    path = _build_pdf(tmp_path, [["Repeated line.", "", "Repeated line."]])
    result = extract_pdf(path)
    texts = [b.text for b in result.sections[0].blocks]
    assert texts == ["Repeated line.", "Repeated line."]


def test_two_parses_of_the_same_source_are_byte_identical(tmp_path):
    path = _build_pdf(tmp_path, [["Stable content."]], outline=[("Ch1", 0)])
    first = extract_pdf(path)
    second = extract_pdf(path)
    assert first == second


def test_explicit_metadata_title_and_author_are_used(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]], title_zh="中文标题", author="中文作者")
    result = extract_pdf(path)
    assert result.title == "中文标题"
    assert result.author == "中文作者"


def test_missing_author_and_language_fall_back(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]], title_zh="Some Title")
    result = extract_pdf(path)
    assert result.author == "Unknown"
    assert result.language == "und"


def test_title_falls_back_to_first_outline_entry_when_info_title_absent(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]], outline=[("Outline Chapter", 0)])
    result = extract_pdf(path)
    assert result.title == "Outline Chapter"


def test_title_falls_back_to_filename_stem_when_no_metadata_or_outline(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]], name="untitled-notes.pdf")
    result = extract_pdf(path)
    assert result.title == "untitled-notes"


def _pdf_with_page_pattern(tmp_path, is_text_page: list[bool], *, name: str = "mixed.pdf") -> Path:
    """按 `is_text_page` 逐页构造：True 是有正文的页，False 是纯图形（无文字展示算子）的页。
    供 non_empty_page_count 与空白页比例资格判定共用，避免重复实现最小 PDF writer 调用。"""
    writer = MinimalPdfWriter()
    pages_root_id = writer.reserve()
    font_id = writer.reserve()
    writer.add(font_id, b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
    blank_stream = b"1 0 0 rg 0 0 10 10 re f"
    text_stream = _content_stream(["Body text."])
    specs = [text_stream if is_text else blank_stream for is_text in is_text_page]
    page_ids = [writer.reserve() for _ in specs]
    content_ids = [writer.reserve() for _ in specs]
    for page_id, content_id, stream_bytes in zip(page_ids, content_ids, specs, strict=True):
        writer.add(content_id, f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii") + stream_bytes + b"\nendstream")
        resources = b"<< /Font << /F1 " + str(font_id).encode("ascii") + b" 0 R >> >>"
        writer.add(
            page_id,
            (
                f"<< /Type /Page /Parent {pages_root_id} 0 R /Resources ".encode("ascii")
                + resources
                + f" /MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] /Contents {content_id} 0 R >>".encode("ascii")
            ),
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    writer.add(pages_root_id, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii"))
    catalog_id = writer.reserve()
    writer.add(catalog_id, f"<< /Type /Catalog /Pages {pages_root_id} 0 R >>".encode("ascii"))
    path = tmp_path / name
    writer.write(path, root_id=catalog_id, info_id=None)
    return path


def test_non_empty_page_count_excludes_blank_pages_mixed_with_text_pages(tmp_path):
    """混合了空白页与正文页的 PDF：non_empty_page_count 只数有文字展示算子的页。"""
    path = _pdf_with_page_pattern(tmp_path, [False, True, False, True, False])
    result = extract_pdf(path)
    assert result.unsupported_reason is None
    assert result.page_count == 5
    assert result.non_empty_page_count == 2


def test_all_text_pages_have_non_empty_page_count_equal_to_page_count(tmp_path):
    path = _build_pdf(tmp_path, [["Page one."], ["Page two."], ["Page three."]])
    result = extract_pdf(path)
    assert result.non_empty_page_count == 3
    assert result.page_count == 3


def test_registry_routes_pdf_to_the_pdf_adapter():
    adapter = get_adapter("pdf")
    assert adapter.source_format == "pdf"


def test_registry_adapter_extract_matches_direct_call(tmp_path):
    path = _build_pdf(tmp_path, [["Body."]], outline=[("Ch1", 0)])
    direct = extract_pdf(path)
    via_registry = get_adapter("pdf").extract(path, None)
    assert via_registry.title == direct.title
    assert [s.title for s in via_registry.sections] == [s.title for s in direct.sections]

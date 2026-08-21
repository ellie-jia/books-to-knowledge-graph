"""生成 `parser/tests/fixtures/multiformat/` 下的 ready/blocked 夹具与 `expected-structure.json`。

纯审查用途：本脚本不在 pytest 运行时执行，也不是 parser 运行时依赖，不依赖 LibreOffice、Word、
网络或任何未 pin 的第三方库。生成后的二进制文件提交进仓库；重跑本脚本必须逐字节复现同样的输出
（固定 ZIP 时间戳、固定对象顺序、固定换行）。

用法：

    uv run --directory parser python tests/fixtures/build_multiformat_fixtures.py
"""

from __future__ import annotations

import json
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from epub_builder import FixtureDoc, NavPoint, build_epub  # noqa: E402

FIXTURES_ROOT = Path(__file__).resolve().parent / "multiformat"
READY = FIXTURES_ROOT / "ready"
BLOCKED = FIXTURES_ROOT / "blocked"

BOOK_TITLE = "结构感知解析实践"
BOOK_AUTHOR = "Books to Knowledge Graph 项目组"
BOOK_LANGUAGE = "zh-CN"

CHAPTER_TITLES = (
    "第一章 结构感知解析",
    "第二章 跨格式坐标与锚点",
    "第三章 资格判定与发布边界",
)
PARAGRAPHS_PER_CHAPTER = 30

# ---------------------------------------------------------------------------
# 共享中文正文内容：epub / text(md) / html / docx 四个格式使用同一份逻辑书。
# PDF 单独使用一份英文正文（见下方 PDF 小节的说明）。
# ---------------------------------------------------------------------------

_SENTENCES_ZH = [
    "解析器需要把不可信的源文件转换成带稳定物理位置的结构化段落，而不是简单拼接成一段纯文本。",
    "章节边界必须来自目录、标题样式或版式信号的归一化结果，不能仅凭段落数量做粗略估计。",
    "锚点身份由文档引用、文本哈希与重复序号共同确定，保证同一来源在两次解析之间保持一致。",
    "跨格式的元数据回退规则统一为显式声明优先，其次取标题，最后使用文件名作为兜底标题。",
    "资源预算必须在读取前和读取后同时生效，防止不可信文件在资格判断之前消耗过多内存或时间。",
    "物理位置例如页码、字块序号或行号只用于展示与调试，不参与稳定身份的计算过程。",
    "同一个知识集合可以混合不同格式的书籍，每本书携带自己的解析器画像与指纹记录。",
    "当解析后端发生变化时，必须生成新的指纹并触发重新构建，而不是悄悄复用旧的结果。",
    "确认后的输入清单一旦有任何一本解析失败，整个任务都不能静默跳过继续发布。",
    "表格、列表与引用块都应当被视为正文的一部分，而不是被丢弃或压缩成纯文本摘要。",
    "扫描版图片页面缺乏可提取的文字层，因此需要单独的能力等级来处理，而不是伪装成已经支持。",
    "遗留版本的授权数据只能通过单向迁移读取，不能反向写回，也不能进入正常发布路径。",
    "段落之间的顺序必须与原始文档的书写顺序保持一致，跨页或跨块的内容也不例外。",
    "安全检查覆盖压缩比、条目数量、路径穿越与外部实体引用，避免恶意文件消耗过多资源。",
    "标题层级归一化需要区分封面页、版权页、目录与正文章节，不能把每一个标题都当作正文章节。",
    "重复出现的完全相同段落需要依靠序号来消歧，保证锚点在语义上保持稳定和唯一。",
]


def _paragraph_zh(index: int) -> str:
    picks = [_SENTENCES_ZH[(index + offset) % len(_SENTENCES_ZH)] for offset in (0, 3, 6, 9, 12, 15)]
    return "".join(picks)


def canonical_chapters_zh() -> list[list[str]]:
    chapters: list[list[str]] = []
    for chapter_index in range(3):
        base = chapter_index * 1000
        paragraphs = [_paragraph_zh(base + i) for i in range(PARAGRAPHS_PER_CHAPTER)]
        chapters.append(paragraphs)
    # 故意在第二章内制造一组完全相同的重复段落，用于验证 occurrenceIndexAmongSameHash 消歧。
    chapters[1][15] = chapters[1][2]
    return chapters


HTML_ENTITY_PARAGRAPH_SOURCE = (
    "<p>比较 A &amp; B 两种方案时，作者写道&mdash;&ldquo;结论未定&rdquo;&mdash;"
    "并使用 &nbsp; 控制间距。</p>"
)
#: 源 HTML 中 " &nbsp; " 是空格+nbsp+空格三个连续空白字符；共享的 normalize_text()
#: 把 U+00A0 视作 \s 一并折叠，因此解码后只剩一个普通空格——这是与 EPUB/text
#: 共用同一套空白折叠规则的直接结果，不是 HTML 专属行为。
HTML_ENTITY_PARAGRAPH_DECODED = "比较 A & B 两种方案时，作者写道—“结论未定”—并使用 控制间距。"

TABLE_ROWS = (
    ("格式", "就绪状态", "阻塞原因"),
    ("epub", "ready", "–"),
    ("text", "ready", "–"),
    ("html", "ready", "–"),
    ("docx", "ready", "–"),
    ("pdf_text", "ready", "–"),
    ("pdf（扫描版）", "blocked", "ocr_required"),
)

TABLE_INSERT_AFTER_PARAGRAPH = 9  # 插入在第二章第 10 段（0-based index 9）之后


def _total_chars(chapters: list[list[str]]) -> int:
    return sum(len(p) for chapter in chapters for p in chapter)


def _total_paragraphs(chapters: list[list[str]]) -> int:
    return sum(len(chapter) for chapter in chapters)


# ---------------------------------------------------------------------------
# EPUB
# ---------------------------------------------------------------------------


def _html_table(rows: tuple[tuple[str, str, str], ...]) -> str:
    header, *body = rows
    thead = "".join(f"<th>{cell}</th>" for cell in header)
    trs = "".join("<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>" for row in body)
    return f"<table><tr>{thead}</tr>{trs}</table>"


def write_epub(chapters: list[list[str]]) -> Path:
    docs = []
    nav_points = []
    hrefs = [f"text/ch0{i + 1}.xhtml" for i in range(3)]
    for i, (title, paragraphs) in enumerate(zip(CHAPTER_TITLES, chapters, strict=True)):
        raw_html = _html_table(TABLE_ROWS) if i == 1 else ""
        docs.append(FixtureDoc(href=hrefs[i], paragraphs=tuple(paragraphs), title=title, raw_html=raw_html))
        nav_points.append(NavPoint(label=title, target=hrefs[i]))
    return build_epub(
        READY / "structured-book.epub",
        docs=docs,
        nav_points=nav_points,
        title=BOOK_TITLE,
        author=BOOK_AUTHOR,
        language=BOOK_LANGUAGE,
    )


# ---------------------------------------------------------------------------
# Markdown（无 frontmatter，测试缺失 metadata 的回退）
# ---------------------------------------------------------------------------


def _markdown_table(rows: tuple[tuple[str, str, str], ...]) -> str:
    header, *body = rows
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join("---" for _ in header) + " |"]
    lines += ["| " + " | ".join(row) + " |" for row in body]
    return "\n".join(lines)


def write_markdown(chapters: list[list[str]]) -> Path:
    parts = [f"# {BOOK_TITLE}\n"]
    for i, (title, paragraphs) in enumerate(zip(CHAPTER_TITLES, chapters, strict=True)):
        parts.append(f"## {title}\n")
        body_paragraphs = list(paragraphs)
        if i == 1:
            body_paragraphs = (
                body_paragraphs[: TABLE_INSERT_AFTER_PARAGRAPH + 1]
                + [_markdown_table(TABLE_ROWS)]
                + body_paragraphs[TABLE_INSERT_AFTER_PARAGRAPH + 1 :]
            )
        parts.append("\n\n".join(body_paragraphs) + "\n")
    path = READY / "plain-book.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(parts), encoding="utf-8", newline="\n")
    return path


# ---------------------------------------------------------------------------
# HTML（显式 metadata，但 lang 非法；含 HTML entity 与 script/style 过滤样例）
# ---------------------------------------------------------------------------


def write_html(chapters: list[list[str]]) -> Path:
    body_parts = [f"<h1>{BOOK_TITLE}</h1>"]
    for i, (title, paragraphs) in enumerate(zip(CHAPTER_TITLES, chapters, strict=True)):
        body_parts.append(f"<h2>{title}</h2>")
        rendered_paragraphs = [f"<p>{p}</p>" for p in paragraphs]
        if i == 0:
            rendered_paragraphs[0] = HTML_ENTITY_PARAGRAPH_SOURCE
        if i == 1:
            rendered_paragraphs = (
                rendered_paragraphs[: TABLE_INSERT_AFTER_PARAGRAPH + 1]
                + [_html_table(TABLE_ROWS)]
                + rendered_paragraphs[TABLE_INSERT_AFTER_PARAGRAPH + 1 :]
            )
        body_parts.extend(rendered_paragraphs)
    html = (
        "<!DOCTYPE html>\n"
        '<html lang="zzzz-not-a-real-tag">\n'
        "<head>\n"
        '<meta charset="utf-8">\n'
        f"<title>{BOOK_TITLE}</title>\n"
        f'<meta name="author" content="{BOOK_AUTHOR}">\n'
        "<style>body { color: red; }</style>\n"
        "<script>console.log('must be excluded from extracted text');</script>\n"
        "</head>\n"
        "<body>\n"
        "<noscript>must be excluded from extracted text</noscript>\n" + "\n".join(body_parts) + "\n"
        "</body>\n</html>\n"
    )
    path = READY / "structured-book.html"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(html, encoding="utf-8", newline="\n")
    return path


# ---------------------------------------------------------------------------
# DOCX（stdlib zipfile/XML 手工构造的最小 OOXML；author 缺失测试 Unknown 回退）
# ---------------------------------------------------------------------------

_CONTENT_TYPES_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    "</Types>"
)

_RELS_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
    'Target="word/document.xml"/>'
    '<Relationship Id="rId2" '
    'Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" '
    'Target="docProps/core.xml"/>'
    "</Relationships>"
)

_DOCUMENT_RELS_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
    'Target="styles.xml"/>'
    "</Relationships>"
)

_STYLES_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>'
    '<w:basedOn w:val="Normal"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/>'
    '<w:basedOn w:val="Normal"/></w:style>'
    "</w:styles>"
)


def _docx_core_xml(*, title: str, author: str | None, language: str | None) -> str:
    creator = f"<dc:creator>{author}</dc:creator>" if author else ""
    lang = f"<dc:language>{language}</dc:language>" if language else ""
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        "<cp:coreProperties "
        'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{title}</dc:title>{creator}{lang}"
        "</cp:coreProperties>"
    )


def _docx_paragraph(text: str, *, style: str | None = None) -> str:
    p_pr = f"<w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr>" if style else ""
    return f"<w:p>{p_pr}<w:r><w:t xml:space=\"preserve\">{text}</w:t></w:r></w:p>"


def _docx_table(rows: tuple[tuple[str, str, str], ...]) -> str:
    def cell(text: str) -> str:
        return f"<w:tc><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:tc>"

    trs = "".join("<w:tr>" + "".join(cell(c) for c in row) + "</w:tr>" for row in rows)
    return (
        "<w:tbl>"
        '<w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>'
        "<w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>" + trs + "</w:tbl>"
    )


def write_docx(chapters: list[list[str]]) -> Path:
    body: list[str] = [_docx_paragraph(BOOK_TITLE, style="Heading1")]
    for i, (title, paragraphs) in enumerate(zip(CHAPTER_TITLES, chapters, strict=True)):
        body.append(_docx_paragraph(title, style="Heading2"))
        rendered = [_docx_paragraph(p) for p in paragraphs]
        if i == 1:
            rendered = (
                rendered[: TABLE_INSERT_AFTER_PARAGRAPH + 1]
                + [_docx_table(TABLE_ROWS)]
                + rendered[TABLE_INSERT_AFTER_PARAGRAPH + 1 :]
            )
        body.extend(rendered)
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>" + "".join(body) + "<w:sectPr/></w:body>"
        "</w:document>"
    )
    # author 缺失，测试 metadata-fallback-v1 的 Unknown 回退；language 显式合法。
    core_xml = _docx_core_xml(title=BOOK_TITLE, author=None, language=BOOK_LANGUAGE)

    path = READY / "structured-book.docx"
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        _docx_write(zf, "[Content_Types].xml", _CONTENT_TYPES_XML)
        _docx_write(zf, "_rels/.rels", _RELS_XML)
        _docx_write(zf, "docProps/core.xml", core_xml)
        _docx_write(zf, "word/document.xml", document_xml)
        _docx_write(zf, "word/styles.xml", _STYLES_XML)
        _docx_write(zf, "word/_rels/document.xml.rels", _DOCUMENT_RELS_XML)
    return path


_FIXED_ZIP_DATE = (1980, 1, 1, 0, 0, 0)


def _docx_write(zf: zipfile.ZipFile, name: str, data: str) -> None:
    info = zipfile.ZipInfo(name, date_time=_FIXED_ZIP_DATE)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    info.create_system = 3
    zf.writestr(info, data)


# ---------------------------------------------------------------------------
# PDF：手工构造，不依赖任何第三方库（pypdf 直到 Task 6 才成为 pin 的运行时依赖）。
#
# 正文使用独立的英文语料而不是共享中文语料：标准 14 内置字体（Courier/Courier-Bold）
# 只覆盖 Latin-1，要正确显示中文正文必须内嵌 CID 字体 + ToUnicode CMap，手工构造该
# 复杂度不划算。/Info 的 Title 仍使用中文（UTF-16BE text string），用来单独验证
# metadata 层面的 Unicode 处理与正文字形渲染是分离关注点。
# ---------------------------------------------------------------------------

_SENTENCES_EN = [
    "Adapters convert untrusted source files into structured blocks with stable physical locations.",
    "Chapter boundaries come from normalized outline, heading style or layout signals, not guesses.",
    "Anchor identity is derived from a document reference, a text hash and an occurrence index.",
    "The shared metadata fallback prefers explicit metadata, then the first heading, then the filename.",
    "Resource budgets apply before and after reading so untrusted files cannot exhaust memory first.",
    "Physical locations such as page numbers or block indexes are display hints, not stable identity.",
    "A single collection can mix formats, and every book carries its own parser descriptor and fingerprint.",
    "Switching a parsing backend must produce a new fingerprint and trigger a rebuild, never silently.",
    "If any confirmed book in the batch fails to parse, the run must not silently skip it and continue.",
    "Tables and lists remain part of the body text instead of being dropped or collapsed into a summary.",
]

PDF_CHAPTER_TITLES = (
    "Chapter 1: Structure-Aware Parsing",
    "Chapter 2: Cross-Format Coordinates and Anchors",
    "Chapter 3: Eligibility and Publication Boundaries",
)
PDF_BOOK_TITLE_ZH = "结构感知解析实践（PDF 版）"
PDF_PARAGRAPHS_PER_CHAPTER = 20


def _paragraph_en(index: int) -> str:
    picks = [_SENTENCES_EN[(index + offset) % len(_SENTENCES_EN)] for offset in (0, 2, 4, 6)]
    return " ".join(picks)


def canonical_chapters_en() -> list[list[str]]:
    chapters: list[list[str]] = []
    for chapter_index in range(3):
        base = chapter_index * 1000
        paragraphs = [_paragraph_en(base + i) for i in range(PDF_PARAGRAPHS_PER_CHAPTER)]
        chapters.append(paragraphs)
    chapters[1][11] = chapters[1][1]  # 与中文夹具一致：制造一组重复段落
    return chapters


def _pdf_escape_literal(text: str) -> bytes:
    data = text.encode("ascii", errors="strict")
    return data.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


def _pdf_literal_string(text: str) -> bytes:
    return b"(" + _pdf_escape_literal(text) + b")"


def _pdf_unicode_string(text: str) -> bytes:
    data = b"\xfe\xff" + text.encode("utf-16-be")
    return b"<" + data.hex().encode("ascii") + b">"


PAGE_WIDTH = 612
PAGE_HEIGHT = 792
MARGIN = 54
FONT_SIZE = 10
HEADING_SIZE = 13
LEADING = 13
CHARS_PER_LINE = 86
LINES_PER_PAGE = 50


def _wrap(text: str, width: int) -> list[str]:
    words = text.split(" ")
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if len(candidate) > width and current:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines or [""]


@dataclass(frozen=True)
class PdfParagraphLocation:
    chapter_index: int
    paragraph_index: int
    pages: tuple[int, ...]  # 1-based page numbers
    first_block_index: int  # 0-based line index of the paragraph's first line on its first page


def _layout_pdf_pages(
    chapters_text: tuple[tuple[str, list[str]], ...],
) -> tuple[list[list[str]], list[PdfParagraphLocation], list[int]]:
    pages: list[list[str]] = [[]]
    chapter_first_page: list[int] = []
    paragraph_locations: list[PdfParagraphLocation] = []

    for chapter_index, (title, paragraphs) in enumerate(chapters_text):
        if pages[-1]:
            pages.append([])
        chapter_first_page.append(len(pages) - 1)
        pages[-1].append(f"# {title}")
        pages[-1].append("")
        for paragraph_index, paragraph in enumerate(paragraphs):
            wrapped = _wrap(paragraph, CHARS_PER_LINE)
            pages_used: list[int] = []
            first_block_index: int | None = None
            for line in wrapped:
                if len(pages[-1]) >= LINES_PER_PAGE:
                    pages.append([])
                page_no = len(pages) - 1
                if page_no not in pages_used:
                    pages_used.append(page_no)
                if first_block_index is None:
                    first_block_index = len(pages[-1])
                pages[-1].append(line)
            pages[-1].append("")
            paragraph_locations.append(
                PdfParagraphLocation(
                    chapter_index=chapter_index,
                    paragraph_index=paragraph_index,
                    pages=tuple(p + 1 for p in pages_used),  # 1-based for display
                    first_block_index=first_block_index or 0,
                )
            )
    return pages, paragraph_locations, chapter_first_page


class MinimalPdfWriter:
    """从零构造合法 PDF 1.4，不依赖任何第三方库。"""

    def __init__(self) -> None:
        self._objects: dict[int, bytes] = {}
        self._next_id = 1

    def reserve(self) -> int:
        oid = self._next_id
        self._next_id += 1
        return oid

    def add(self, oid: int, body: bytes) -> None:
        self._objects[oid] = body

    def write(self, path: Path, *, root_id: int, info_id: int | None) -> None:
        assert set(self._objects) == set(range(1, self._next_id)), "object id 必须连续且全部写入"
        out = bytearray()
        out += b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
        offsets: dict[int, int] = {}
        for oid in range(1, self._next_id):
            offsets[oid] = len(out)
            out += f"{oid} 0 obj\n".encode("ascii")
            out += self._objects[oid]
            out += b"\nendobj\n"
        xref_offset = len(out)
        max_id = self._next_id - 1
        out += f"xref\n0 {max_id + 1}\n".encode("ascii")
        out += b"0000000000 65535 f \n"
        for oid in range(1, max_id + 1):
            out += f"{offsets[oid]:010d} 00000 n \n".encode("ascii")
        trailer = f"trailer\n<< /Size {max_id + 1} /Root {root_id} 0 R"
        if info_id is not None:
            trailer += f" /Info {info_id} 0 R"
        trailer += " >>\nstartxref\n"
        out += trailer.encode("ascii")
        out += f"{xref_offset}\n%%EOF".encode("ascii")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(bytes(out))


def _page_content_stream(lines: list[str]) -> bytes:
    y = PAGE_HEIGHT - MARGIN
    parts = [b"BT"]
    for line in lines:
        if not line:
            y -= LEADING
            continue
        if line.startswith("# "):
            font, size, text = b"/F2", HEADING_SIZE, line[2:]
        else:
            font, size, text = b"/F1", FONT_SIZE, line
        parts.append(font + f" {size} Tf".encode("ascii"))
        parts.append(f"1 0 0 1 {MARGIN} {y} Tm".encode("ascii"))
        parts.append(b"(" + _pdf_escape_literal(text) + b") Tj")
        y -= LEADING
    parts.append(b"ET")
    return b"\n".join(parts)


def _build_pdf_with_outline(
    path: Path,
    *,
    pages_lines: list[list[str]],
    chapter_first_page: list[int],
    chapter_titles: tuple[str, ...],
    title_zh: str,
    author: str | None,
) -> None:
    writer = MinimalPdfWriter()
    font1_id = writer.reserve()
    writer.add(font1_id, b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
    font2_id = writer.reserve()
    writer.add(font2_id, b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>")

    pages_root_id = writer.reserve()
    page_ids = [writer.reserve() for _ in pages_lines]
    content_ids = [writer.reserve() for _ in pages_lines]

    for page_id, content_id, lines in zip(page_ids, content_ids, pages_lines, strict=True):
        stream_bytes = _page_content_stream(lines)
        writer.add(
            content_id,
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii") + stream_bytes + b"\nendstream",
        )
        writer.add(
            page_id,
            (
                f"<< /Type /Page /Parent {pages_root_id} 0 R "
                f"/Resources << /Font << /F1 {font1_id} 0 R /F2 {font2_id} 0 R >> >> "
                f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] /Contents {content_id} 0 R >>"
            ).encode("ascii"),
        )

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    writer.add(pages_root_id, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii"))

    outline_root_id = writer.reserve()
    outline_item_ids = [writer.reserve() for _ in chapter_titles]
    for i, chapter_title in enumerate(chapter_titles):
        dest_page_id = page_ids[chapter_first_page[i]]
        entry = b"<< /Title " + _pdf_unicode_string(chapter_title)
        entry += f" /Parent {outline_root_id} 0 R".encode("ascii")
        if i > 0:
            entry += f" /Prev {outline_item_ids[i - 1]} 0 R".encode("ascii")
        if i < len(chapter_titles) - 1:
            entry += f" /Next {outline_item_ids[i + 1]} 0 R".encode("ascii")
        entry += f" /Dest [{dest_page_id} 0 R /Fit]".encode("ascii")
        entry += b" >>"
        writer.add(outline_item_ids[i], entry)
    writer.add(
        outline_root_id,
        (
            f"<< /Type /Outlines /First {outline_item_ids[0]} 0 R /Last {outline_item_ids[-1]} 0 R "
            f"/Count {len(outline_item_ids)} >>"
        ).encode("ascii"),
    )

    catalog_id = writer.reserve()
    info_id = writer.reserve()
    info_body = b"<< /Title " + _pdf_unicode_string(title_zh)
    if author is not None:
        info_body += b" /Author " + _pdf_literal_string(author)
    info_body += b" /Producer " + _pdf_literal_string("books-to-knowledge-graph fixture generator")
    info_body += b" >>"
    writer.add(info_id, info_body)

    writer.add(
        catalog_id,
        f"<< /Type /Catalog /Pages {pages_root_id} 0 R /Outlines {outline_root_id} 0 R >>".encode("ascii"),
    )
    writer.write(path, root_id=catalog_id, info_id=info_id)


def write_pdf(chapters_en: list[list[str]]) -> tuple[Path, list[PdfParagraphLocation], list[int], int]:
    chapters_text = tuple(zip(PDF_CHAPTER_TITLES, chapters_en, strict=True))
    pages_lines, paragraph_locations, chapter_first_page = _layout_pdf_pages(chapters_text)
    path = READY / "text-layer-book.pdf"
    # author 与 language 均缺失（PDF Info 字典没有标准 Language 键），测试双重 Unknown/und 回退。
    _build_pdf_with_outline(
        path,
        pages_lines=pages_lines,
        chapter_first_page=chapter_first_page,
        chapter_titles=PDF_CHAPTER_TITLES,
        title_zh=PDF_BOOK_TITLE_ZH,
        author=None,
    )
    return path, paragraph_locations, chapter_first_page, len(pages_lines)


def write_image_only_pdf() -> Path:
    """5 页只含矢量图形、零文本层的 PDF，用于 blocked/ocr_required 夹具。"""
    pages_lines: list[list[str]] = [[] for _ in range(5)]
    writer = MinimalPdfWriter()
    pages_root_id = writer.reserve()
    page_ids = [writer.reserve() for _ in pages_lines]
    content_ids = [writer.reserve() for _ in pages_lines]
    rect_stream = f"1 0 0 rg {MARGIN} {MARGIN} {PAGE_WIDTH - 2 * MARGIN} {PAGE_HEIGHT - 2 * MARGIN} re f".encode(
        "ascii"
    )
    for page_id, content_id in zip(page_ids, content_ids, strict=True):
        writer.add(
            content_id,
            f"<< /Length {len(rect_stream)} >>\nstream\n".encode("ascii") + rect_stream + b"\nendstream",
        )
        writer.add(
            page_id,
            (
                f"<< /Type /Page /Parent {pages_root_id} 0 R /Resources << >> "
                f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] /Contents {content_id} 0 R >>"
            ).encode("ascii"),
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    writer.add(pages_root_id, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii"))
    catalog_id = writer.reserve()
    info_id = writer.reserve()
    writer.add(
        info_id,
        b"<< /Title " + _pdf_unicode_string("扫描版样书（无文本层）") + b" >>",
    )
    writer.add(catalog_id, f"<< /Type /Catalog /Pages {pages_root_id} 0 R >>".encode("ascii"))
    path = BLOCKED / "image-only-book.pdf"
    writer.write(path, root_id=catalog_id, info_id=info_id)
    return path


# ---------------------------------------------------------------------------
# expected-structure.json
# ---------------------------------------------------------------------------


def _metadata_fallback_matrix() -> dict:
    return {
        "rule": "metadata-fallback-v1",
        "title": "显式 metadata > 首个文档标题 > 文件名 stem",
        "author": "缺失或空白时写 Unknown",
        "language": "缺失或非法（无法规范化为合法 BCP 47）时写 und",
        "scenarios": [
            {
                "case": "explicit_valid",
                "fixture": "ready/structured-book.epub",
                "input": {"title": BOOK_TITLE, "author": BOOK_AUTHOR, "language": BOOK_LANGUAGE},
                "expected": {"title": BOOK_TITLE, "author": BOOK_AUTHOR, "language": BOOK_LANGUAGE},
            },
            {
                "case": "missing_all",
                "fixture": "ready/plain-book.md",
                "input": {"title": None, "author": None, "language": None},
                "expected": {"title": BOOK_TITLE, "author": "Unknown", "language": "und"},
                "note": "title 回退到文档内第一个标题（顶层 H1），不是文件名 stem，因为该 H1 存在",
            },
            {
                "case": "explicit_illegal_language",
                "fixture": "ready/structured-book.html",
                "input": {"title": BOOK_TITLE, "author": BOOK_AUTHOR, "language": "zzzz-not-a-real-tag"},
                "expected": {"title": BOOK_TITLE, "author": BOOK_AUTHOR, "language": "und"},
            },
            {
                "case": "explicit_missing_author",
                "fixture": "ready/structured-book.docx",
                "input": {"title": BOOK_TITLE, "author": None, "language": BOOK_LANGUAGE},
                "expected": {"title": BOOK_TITLE, "author": "Unknown", "language": BOOK_LANGUAGE},
            },
            {
                "case": "explicit_title_missing_author_and_language",
                "fixture": "ready/text-layer-book.pdf",
                "input": {"title": PDF_BOOK_TITLE_ZH, "author": None, "language": None},
                "expected": {"title": PDF_BOOK_TITLE_ZH, "author": "Unknown", "language": "und"},
            },
        ],
    }


def main() -> None:
    chapters_zh = canonical_chapters_zh()
    assert _total_paragraphs(chapters_zh) >= 50
    assert _total_chars(chapters_zh) >= 20_000

    chapters_en = canonical_chapters_en()
    assert _total_paragraphs(chapters_en) >= 50
    assert _total_chars(chapters_en) >= 20_000

    write_epub(chapters_zh)
    write_markdown(chapters_zh)
    write_html(chapters_zh)
    write_docx(chapters_zh)
    pdf_path, pdf_paragraph_locations, pdf_chapter_first_page, pdf_page_count = write_pdf(chapters_en)
    write_image_only_pdf()

    cross_page = next((loc for loc in pdf_paragraph_locations if len(loc.pages) > 1), None)

    expected = {
        "sharedChineseContent": {
            "bookTitle": BOOK_TITLE,
            "author": BOOK_AUTHOR,
            "language": BOOK_LANGUAGE,
            "chapterTitles": list(CHAPTER_TITLES),
            "paragraphsPerChapter": PARAGRAPHS_PER_CHAPTER,
            "paragraphCount": _total_paragraphs(chapters_zh),
            "bodyCharacterCount": _total_chars(chapters_zh),
            "chapters": [
                {"title": title, "paragraphs": paragraphs}
                for title, paragraphs in zip(CHAPTER_TITLES, chapters_zh, strict=True)
            ],
            "duplicateParagraph": {
                "chapterIndex": 1,
                "paragraphIndices": [2, 15],
                "note": "两个 index 的段落文本逐字符相同，用于验证 occurrenceIndexAmongSameHash 消歧",
            },
            "table": {"insertedAfterParagraphIndex": TABLE_INSERT_AFTER_PARAGRAPH, "chapterIndex": 1, "rows": [list(r) for r in TABLE_ROWS]},
        },
        "fixtures": {
            "ready/structured-book.epub": {
                "sourceFormat": "epub",
                "title": BOOK_TITLE,
                "author": BOOK_AUTHOR,
                "language": BOOK_LANGUAGE,
                "chapterTitleOrder": list(CHAPTER_TITLES),
                "documentRefPattern": "text/ch0{n}.xhtml (n=1..3)",
                "physicalLocationKind": "epub",
            },
            "ready/plain-book.md": {
                "sourceFormat": "text",
                "title": BOOK_TITLE,
                "author": None,
                "language": None,
                "chapterTitleOrder": list(CHAPTER_TITLES),
                "documentRefPattern": "single document ref (whole file)",
                "physicalLocationKind": "text",
                "physicalLocationField": "lineStart/lineEnd",
            },
            "ready/structured-book.html": {
                "sourceFormat": "html",
                "title": BOOK_TITLE,
                "author": BOOK_AUTHOR,
                "language": "zzzz-not-a-real-tag",
                "chapterTitleOrder": list(CHAPTER_TITLES),
                "documentRefPattern": "single document ref (whole file)",
                "physicalLocationKind": "html",
                "physicalLocationField": "blockStart/blockEnd",
                "htmlEntityParagraph": {
                    "chapterIndex": 0,
                    "paragraphIndex": 0,
                    "sourceHtml": HTML_ENTITY_PARAGRAPH_SOURCE,
                    "expectedDecodedText": HTML_ENTITY_PARAGRAPH_DECODED,
                },
                "excludedFromExtractedText": ["<style>", "<script>", "<noscript>"],
            },
            "ready/structured-book.docx": {
                "sourceFormat": "docx",
                "title": BOOK_TITLE,
                "author": None,
                "language": BOOK_LANGUAGE,
                "chapterTitleOrder": list(CHAPTER_TITLES),
                "documentRefPattern": "word/document.xml",
                "physicalLocationKind": "docx",
                "physicalLocationField": "blockStart/blockEnd",
                "headingStyles": {"bookTitle": "Heading1", "chapterTitle": "Heading2", "body": None},
            },
            "ready/text-layer-book.pdf": {
                "sourceFormat": "pdf_text",
                "title": PDF_BOOK_TITLE_ZH,
                "author": None,
                "language": None,
                "chapterTitleOrder": list(PDF_CHAPTER_TITLES),
                "documentRefPattern": "page/{n:06d}",
                "physicalLocationKind": "pdf",
                "physicalLocationField": "pageStart/pageEnd",
                "pageCount": pdf_page_count,
                "chapterFirstPage1Based": [p + 1 for p in pdf_chapter_first_page],
                "paragraphCount": _total_paragraphs(chapters_en),
                "bodyCharacterCount": _total_chars(chapters_en),
                "duplicateParagraph": {"chapterIndex": 1, "paragraphIndices": [1, 11]},
                "crossPageParagraph": (
                    None
                    if cross_page is None
                    else {
                        "chapterIndex": cross_page.chapter_index,
                        "paragraphIndex": cross_page.paragraph_index,
                        "pages": list(cross_page.pages),
                        "note": (
                            "该段落的换行内容跨越了两页；Task 6 的 PDF adapter 按页产出 page-local "
                            "block，本夹具只记录跨页事实本身，不预先断言这两个 block 必须被合并成一个段落。"
                        ),
                    }
                ),
                "paragraphLocations": [
                    {
                        "chapterIndex": loc.chapter_index,
                        "paragraphIndex": loc.paragraph_index,
                        "pages": list(loc.pages),
                        "firstBlockIndex": loc.first_block_index,
                    }
                    for loc in pdf_paragraph_locations
                ],
            },
        },
        "blocked": {
            "blocked/image-only-book.pdf": {
                "sourceFormat": "pdf_text",
                "unsupportedReason": "ocr_required",
                "pageCount": 5,
                "note": "每页只有矢量图形内容流，没有任何文本展示算子，可提取文本为空。",
            }
        },
        "metadataFallback": _metadata_fallback_matrix(),
        "eligibilityThresholds": {
            "minParagraphCount": 50,
            "minBodyCharacterCount": 20_000,
            "minParagraphsPerChapter": 1,
        },
    }

    (FIXTURES_ROOT / "expected-structure.json").write_text(
        json.dumps(expected, ensure_ascii=False, indent=2, sort_keys=False) + "\n", encoding="utf-8"
    )

    print(f"epub/md/html/docx 正文段落数={_total_paragraphs(chapters_zh)}, 字符数={_total_chars(chapters_zh)}")
    print(f"pdf 正文段落数={_total_paragraphs(chapters_en)}, 字符数={_total_chars(chapters_en)}, 页数={pdf_page_count}")
    print(f"pdf 跨页段落: {cross_page}")


if __name__ == "__main__":
    main()

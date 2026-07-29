"""程序化构造最小 EPUB，用于解析器测试。

刻意不依赖任何 EPUB 库：夹具必须完全可预测，且与被测代码不共享实现。
"""

from __future__ import annotations

import zipfile
from dataclasses import dataclass, field
from pathlib import Path

CONTAINER_XML = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""


@dataclass(frozen=True)
class FixtureDoc:
    """一个 spine 文档。"""

    href: str
    paragraphs: tuple[str, ...]
    title: str | None = None
    linear: bool = True
    #: 额外插入的原始 HTML，用于测试非段落 block
    raw_html: str = ""


@dataclass(frozen=True)
class NavPoint:
    """一个 NCX navPoint。target 可带 fragment，例如 `text/ch01.xhtml#s2`。"""

    label: str
    target: str
    children: tuple["NavPoint", ...] = field(default_factory=tuple)


def _doc_xhtml(doc: FixtureDoc) -> str:
    title = doc.title or ""
    heading = f"<h1>{title}</h1>" if title else ""
    body = "".join(f"<p>{text}</p>" for text in doc.paragraphs)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml"><head>'
        f"<title>{title}</title></head><body>{heading}{body}{doc.raw_html}</body></html>"
    )


def _content_opf(docs: tuple[FixtureDoc, ...], title: str, author: str, language: str) -> str:
    manifest = "".join(
        f'<item id="d{index}" href="{doc.href}" media-type="application/xhtml+xml"/>'
        for index, doc in enumerate(docs)
    )
    spine = "".join(
        f'<itemref idref="d{index}"{"" if doc.linear else ' linear="no"'}/>'
        for index, doc in enumerate(docs)
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{title}</dc:title><dc:creator>{author}</dc:creator>"
        f"<dc:language>{language}</dc:language>"
        '<dc:identifier id="bookid">urn:uuid:fixture</dc:identifier>'
        "</metadata>"
        "<manifest>"
        f'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>{manifest}'
        "</manifest>"
        f'<spine toc="ncx">{spine}</spine>'
        "</package>"
    )


def _nav_points_xml(points: tuple[NavPoint, ...], counter: list[int]) -> str:
    chunks = []
    for point in points:
        counter[0] += 1
        index = counter[0]
        nested = _nav_points_xml(point.children, counter)
        chunks.append(
            f'<navPoint id="np{index}" playOrder="{index}">'
            f"<navLabel><text>{point.label}</text></navLabel>"
            f'<content src="{point.target}"/>{nested}</navPoint>'
        )
    return "".join(chunks)


def _toc_ncx(points: tuple[NavPoint, ...], title: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
        '<head><meta name="dtb:uid" content="urn:uuid:fixture"/></head>'
        f"<docTitle><text>{title}</text></docTitle>"
        f"<navMap>{_nav_points_xml(points, [0])}</navMap>"
        "</ncx>"
    )


def _encryption_xml(hrefs: tuple[str, ...], algorithm: str) -> str:
    entries = "".join(
        "<EncryptedData>"
        f'<EncryptionMethod Algorithm="{algorithm}"/>'
        f'<CipherData><CipherReference URI="{href}"/></CipherData>'
        "</EncryptedData>"
        for href in hrefs
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" '
        'xmlns:enc="http://www.w3.org/2001/04/xmlenc#">'
        f"{entries}</encryption>"
    )


#: 固定时间戳。zipfile 默认写当前时间，会让同一份夹具每次生成不同 SHA-256，
#: 进而让 Task 14 提交的 golden manifest 每次都变。
FIXED_ZIP_DATE = (1980, 1, 1, 0, 0, 0)


def _write(zf: zipfile.ZipFile, name: str, data: str, *, compress: int = zipfile.ZIP_DEFLATED) -> None:
    """写入一个逐字节确定的 zip 条目：固定时间、固定权限、固定压缩方式。"""
    info = zipfile.ZipInfo(name, date_time=FIXED_ZIP_DATE)
    info.compress_type = compress
    info.external_attr = 0o644 << 16
    info.create_system = 3  # Unix，避免随平台变化
    zf.writestr(info, data)


def build_epub(
    path: Path,
    *,
    docs: list[FixtureDoc],
    nav_points: list[NavPoint],
    title: str = "Fixture Book",
    author: str = "Fixture Author",
    language: str = "zh-CN",
    encrypted_hrefs: tuple[str, ...] = (),
    encryption_algorithm: str = "http://www.idpf.org/2008/embedding",
    extra_files: dict[str, str] | None = None,
) -> Path:
    """写出一个最小但合法的 EPUB，返回路径。"""
    docs_tuple = tuple(docs)
    points_tuple = tuple(nav_points)
    path.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        # mimetype 必须是第一个条目且不压缩
        _write(zf, "mimetype", "application/epub+zip", compress=zipfile.ZIP_STORED)
        _write(zf, "META-INF/container.xml", CONTAINER_XML)
        _write(zf, "content.opf", _content_opf(docs_tuple, title, author, language))
        _write(zf, "toc.ncx", _toc_ncx(points_tuple, title))
        for doc in docs_tuple:
            _write(zf, doc.href, _doc_xhtml(doc))
        if encrypted_hrefs:
            _write(zf, "META-INF/encryption.xml", _encryption_xml(encrypted_hrefs, encryption_algorithm))
        for name, contents in (extra_files or {}).items():
            _write(zf, name, contents)
    return path

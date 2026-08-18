"""EPUB 容器读取：container.xml → OPF → manifest → linear spine。

只用标准库，保证同一 fingerprint 对应同一解析后端。
"""

from __future__ import annotations

import codecs
import posixpath
import re
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from urllib.parse import unquote
from xml.etree import ElementTree

from books_to_kg.config import DEFAULT_PARSER_CONFIG, ParserConfig
from books_to_kg.epub.safety import assert_archive_safe, safe_fromstring

OPF_NS = "{http://www.idpf.org/2007/opf}"
DC_NS = "{http://purl.org/dc/elements/1.1/}"
CONTAINER_NS = "{urn:oasis:names:tc:opendocument:xmlns:container}"


class EpubStructureError(RuntimeError):
    """EPUB 结构无法解析，且不是受保护内容导致的。"""


#: EPUB 3 §3.2：XML 与内容文档只允许 UTF-8 或 UTF-16。
_ALLOWED_XML_ENCODINGS = frozenset({"utf-8", "utf8", "utf-16", "utf-16le", "utf-16be", "utf16"})
_XML_DECLARED_ENCODING = re.compile(rb"""^<\?xml[^>]*?encoding=["']([\w.\-]+)["']""")


def decode_xml(data: bytes, href: str) -> str:
    """按 BOM 与 XML 声明解码，只接受 EPUB 允许的 UTF-8 与 UTF-16。

    不用 `errors="replace"`：把解码失败悄悄变成 `�` 再继续，最终产出的是一份看似
    `ready` 实则损坏的来源。宁可让这本书解析失败。
    也不猜测其他编码——猜错同样产出乱码正文，只是更难发现。
    """
    if data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        raise EpubStructureError(f"{href} 使用 UTF-32，EPUB 只允许 UTF-8 与 UTF-16")
    if data.startswith(codecs.BOM_UTF8):
        encoding = "utf-8-sig"
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        encoding = "utf-16"  # 字节序由 BOM 决定
    else:
        declared = _XML_DECLARED_ENCODING.match(data)
        encoding = declared.group(1).decode("ascii").lower() if declared else "utf-8"
        if encoding not in _ALLOWED_XML_ENCODINGS:
            raise EpubStructureError(
                f"{href} 声明了 EPUB 不允许的编码 {encoding}；只支持 UTF-8 与 UTF-16"
            )
    try:
        return data.decode(encoding)
    except UnicodeDecodeError as error:
        raise EpubStructureError(
            f"{href} 不是合法 {encoding.upper()}，无法可信地提取正文：{error}"
        ) from error


@dataclass(frozen=True)
class SpineItem:
    """linear spine 中的一个文档。`href` 是 zip 内完整路径。"""

    idref: str
    href: str
    media_type: str
    order: int


@dataclass
class EpubContainer:
    path: Path
    opf_href: str
    title: str
    author: str
    language: str
    ncx_href: str | None
    nav_href: str | None
    linear_spine: tuple[SpineItem, ...]
    non_linear_hrefs: tuple[str, ...]
    all_names: tuple[str, ...]
    #: manifest 声明的资源 href → media type。加密分类靠它确认目标"确实是字体"。
    manifest_media_types: Mapping[str, str]

    def read_bytes(self, href: str) -> bytes:
        with zipfile.ZipFile(self.path) as zf:
            try:
                return zf.read(href)
            except KeyError:
                # Some EPUB producers percent-encode spaces in OPF hrefs while
                # leaving the corresponding ZIP member name unencoded.
                decoded_href = unquote(href)
                if decoded_href == href:
                    raise
                return zf.read(decoded_href)

    def read_text(self, href: str) -> str:
        return decode_xml(self.read_bytes(href), href)


def _find_opf_href(zf: zipfile.ZipFile) -> str:
    """container.xml 走与其他 XML 相同的安全解析入口。

    正则会把注释里的 `full-path` 当真，也绕过了刚建立的 DOCTYPE 实体防护。
    读不出时退回扫描 zip 内的 `.opf`——那一步不解析任何不可信 XML。
    """
    try:
        root: ElementTree.Element | None = safe_fromstring(zf.read("META-INF/container.xml"))
    except (KeyError, ElementTree.ParseError):
        root = None

    if root is not None:
        # 少数书籍省略 container 命名空间，两种写法都认
        for tag in (f"{CONTAINER_NS}rootfile", "rootfile"):
            for rootfile in root.iter(tag):
                full_path = (rootfile.get("full-path") or "").strip()
                if full_path.endswith(".opf"):
                    return full_path

    candidates = sorted(name for name in zf.namelist() if name.endswith(".opf"))
    if not candidates:
        raise EpubStructureError("EPUB 中找不到 OPF package document")
    return candidates[0]


def _text_of(root: ElementTree.Element, tag: str, default: str) -> str:
    node = root.find(f".//{DC_NS}{tag}")
    if node is None or node.text is None or not node.text.strip():
        return default
    return node.text.strip()


def read_container(path: Path, config: ParserConfig = DEFAULT_PARSER_CONFIG) -> EpubContainer:
    # 任何读取之前先过安全闸门
    assert_archive_safe(path, config)

    with zipfile.ZipFile(path) as zf:
        names = tuple(zf.namelist())
        opf_href = _find_opf_href(zf)
        opf_dir = posixpath.dirname(opf_href)
        root = safe_fromstring(zf.read(opf_href))

        manifest: dict[str, tuple[str, str]] = {}
        nav_href: str | None = None
        for item in root.iter(f"{OPF_NS}item"):
            item_id = item.get("id")
            href = item.get("href")
            if item_id is None or href is None:
                continue
            resolved = posixpath.normpath(posixpath.join(opf_dir, href)) if opf_dir else href
            manifest[item_id] = (resolved, item.get("media-type", ""))
            # EPUB3 navigation document 由 properties="nav" 标记
            if "nav" in (item.get("properties") or "").split():
                nav_href = resolved

        spine_node = root.find(f".//{OPF_NS}spine")
        if spine_node is None:
            raise EpubStructureError("OPF 缺少 spine")

        linear: list[SpineItem] = []
        non_linear: list[str] = []
        for itemref in spine_node.iter(f"{OPF_NS}itemref"):
            idref = itemref.get("idref")
            if idref is None:
                raise EpubStructureError("OPF spine itemref 缺少 idref")
            if idref not in manifest:
                raise EpubStructureError(f"OPF spine 引用了 manifest 中不存在的 idref：{idref}")
            href, media_type = manifest[idref]
            if itemref.get("linear", "yes").lower() == "no":
                non_linear.append(href)
                continue
            linear.append(SpineItem(idref=idref, href=href, media_type=media_type, order=len(linear) + 1))

        ncx_id = spine_node.get("toc")
        ncx_href = manifest[ncx_id][0] if ncx_id and ncx_id in manifest else None

        return EpubContainer(
            path=path,
            opf_href=opf_href,
            title=_text_of(root, "title", "未命名"),
            author=_text_of(root, "creator", "未知作者"),
            language=_text_of(root, "language", "und"),
            ncx_href=ncx_href,
            nav_href=nav_href,
            linear_spine=tuple(linear),
            non_linear_hrefs=tuple(non_linear),
            all_names=names,
            manifest_media_types=MappingProxyType(
                {href: media_type for href, media_type in manifest.values()}
            ),
        )

"""NCX navMap 提取。

只做"读出目录声明了什么"，不判断哪个 target 是章节——那是 Task 8 的归一化职责。
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from xml.etree import ElementTree

from books_to_kg.epub.container import EpubContainer
from books_to_kg.epub.safety import safe_fromstring

NCX_NS = "{http://www.daisy.org/z3986/2005/ncx/}"
XHTML_NS = "{http://www.w3.org/1999/xhtml}"
EPUB_NS = "{http://www.idpf.org/2007/ops}"


@dataclass(frozen=True)
class NavTarget:
    label: str
    href: str
    fragment: str | None
    depth: int
    play_order: int
    #: href 是否指向 linear spine 中真实存在的文档
    resolvable: bool


def _walk(node: ElementTree.Element, depth: int, counter: list[int], out: list[tuple]) -> None:
    for point in node.findall(f"{NCX_NS}navPoint"):
        label_node = point.find(f"{NCX_NS}navLabel/{NCX_NS}text")
        content = point.find(f"{NCX_NS}content")
        label = (label_node.text or "").strip() if label_node is not None else ""
        src = content.get("src", "") if content is not None else ""
        counter[0] += 1
        out.append((label, src, depth, counter[0]))
        _walk(point, depth + 1, counter, out)


def _walk_nav_ol(node, depth: int, counter: list[int], out: list[tuple]) -> None:
    """遍历 EPUB3 navigation document 的嵌套 <ol><li><a>。"""
    for item in node.findall(f"{XHTML_NS}li"):
        anchor = item.find(f"{XHTML_NS}a")
        if anchor is not None:
            counter[0] += 1
            label = "".join(anchor.itertext()).strip()
            out.append((label, anchor.get("href", ""), depth, counter[0]))
        for nested in item.findall(f"{XHTML_NS}ol"):
            _walk_nav_ol(nested, depth + 1, counter, out)


def _read_ncx(container: EpubContainer) -> list[tuple] | None:
    if container.ncx_href is None or container.ncx_href not in container.all_names:
        return None
    root = safe_fromstring(container.read_bytes(container.ncx_href))
    nav_map = root.find(f"{NCX_NS}navMap")
    if nav_map is None:
        return None
    raw: list[tuple] = []
    _walk(nav_map, 0, [0], raw)
    return raw


def _read_epub3_nav(container: EpubContainer) -> list[tuple] | None:
    """EPUB3 navigation document 回退。没有 NCX 的 EPUB3 书籍走这条路。"""
    if container.nav_href is None or container.nav_href not in container.all_names:
        return None
    root = safe_fromstring(container.read_bytes(container.nav_href))
    toc = None
    for nav in root.iter(f"{XHTML_NS}nav"):
        if nav.get(f"{EPUB_NS}type") == "toc":
            toc = nav
            break
    if toc is None:
        return None
    lists = toc.findall(f"{XHTML_NS}ol")
    if not lists:
        return None
    raw: list[tuple] = []
    counter = [0]
    for ordered in lists:
        _walk_nav_ol(ordered, 0, counter, raw)
    return raw


def read_nav_targets(container: EpubContainer) -> tuple[tuple[NavTarget, ...], str]:
    """返回 (目录条目, 来源)。来源为 `ncx` | `nav` | `none`。

    优先 NCX——两本样书都带 NCX，且它的层级语义最明确。没有 NCX 时回退到 EPUB3
    navigation document，避免把纯 EPUB3 书籍一律判为不合格。
    """
    raw = _read_ncx(container)
    source = "ncx"
    base_href = container.ncx_href
    if raw is None:
        raw = _read_epub3_nav(container)
        source = "nav"
        base_href = container.nav_href
    if raw is None:
        return (), "none"

    base_dir = posixpath.dirname(base_href or "")
    spine_hrefs = {item.href for item in container.linear_spine}

    targets: list[NavTarget] = []
    for label, src, depth, play_order in raw:
        if not src:
            continue
        href, _, fragment = src.partition("#")
        resolved = posixpath.normpath(posixpath.join(base_dir, href)) if base_dir else href
        targets.append(
            NavTarget(
                label=label,
                href=resolved,
                fragment=fragment or None,
                depth=depth,
                play_order=play_order,
                resolvable=resolved in spine_hrefs,
            )
        )
    return tuple(targets), source

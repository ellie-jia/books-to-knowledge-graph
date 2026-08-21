"""逐行标题边界检测：ATX/Setext Markdown、RST、AsciiDoc 与多语言编号章节标题。

只产出边界记录（行号 + 标题文本 + 层级），不产出"检测到 N 章"这类计数——计数本身不是
产品合同，边界才是。正文中的假阳性（"第 3 章提到……"这类长段落）通过两条规则排除：
必须是单独一行，且整行长度不超过 `MAX_HEADING_LINE_LENGTH`。fenced code block 内部
的行一律不参与检测。
"""

from __future__ import annotations

import re
from dataclasses import dataclass

#: 标题候选行的最大字符数；超过此长度的编号章节行视为正文中提到章节号的假阳性。
#: Markdown ATX/RST/AsciiDoc 标题不受此限制——它们的语法本身已经消除了歧义。
MAX_HEADING_LINE_LENGTH = 80

_CJK_DIGITS = "0-9一二三四五六七八九十百千零两"
_THAI_DIGITS = "0-9๐-๙"
_PERSIAN_DIGITS = "0-9۰-۹"

#: 编号章节标题：中文「第X章/节/篇/部分」、英文 Chapter/Part、韩文「제N장/부」、
#: 泰文「บทที่ N」、波斯文「فصل N」、裸罗马数字「IV. Title」。
#: 改造自 book-to-skill 的多语言标题识别思路，但输出边界记录而非计数。
_NUMBERED_CHAPTER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(rf"^第\s*[{_CJK_DIGITS}]+\s*(?:部分|[章节篇回讲课])"),
    re.compile(r"^(?:chapter|part)\s+([0-9]+|[ivxlcdm]+)\b", re.IGNORECASE),
    re.compile(r"^제\s*[0-9]+\s*(?:장|부)"),
    re.compile(rf"^บทที่\s*[{_THAI_DIGITS}]+"),
    re.compile(rf"^فصل\s*[{_PERSIAN_DIGITS}]+"),
    re.compile(r"^[IVXLCDM]+[.\s]"),
)

_ATX = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_SETEXT_H1_UNDERLINE = re.compile(r"^=+\s*$")
_SETEXT_H2_UNDERLINE = re.compile(r"^-+\s*$")
_ASCIIDOC = re.compile(r"^(=+)\s+(.+?)\s*$")
#: RST underline/overline 允许的标点符号集合（docutils 允许任意非字母数字标点，
#: 这里固定一个实用子集，覆盖真实样书常见写法）。
_RST_UNDERLINE_CHARS = frozenset("=-`:'\"~^_*+#<>")
_CODE_FENCE = re.compile(r"^\s*(```|~~~)")


@dataclass(frozen=True)
class HeadingCandidate:
    line_index: int  # 0-based，指向标题本身所在行（Setext/RST 指向标题文字行，不是下划线行）
    level: int  # 1 = 最高层级
    title: str
    kind: str  # atx | setext | rst | asciidoc | numbered


def compute_fence_flags(lines: tuple[str, ...]) -> tuple[bool, ...]:
    """返回每一行是否处于 fenced code block 内部（含围栏行本身）。"""
    inside = False
    flags: list[bool] = []
    for line in lines:
        is_fence = bool(_CODE_FENCE.match(line))
        if is_fence:
            flags.append(True)
            inside = not inside
        else:
            flags.append(inside)
    return tuple(flags)


def _is_rst_underline(line: str, min_length: int) -> str | None:
    stripped = line.strip()
    if len(stripped) < max(1, min_length):
        return None
    chars = set(stripped)
    if len(chars) == 1 and next(iter(chars)) in _RST_UNDERLINE_CHARS:
        return stripped[0]
    return None


def detect_markdown_headings(lines: tuple[str, ...]) -> list[HeadingCandidate]:
    """ATX (`#`) 与 Setext（标题行 + `===`/`---` 下划线）标题。"""
    in_fence = compute_fence_flags(lines)
    candidates: list[HeadingCandidate] = []
    index = 0
    while index < len(lines):
        if in_fence[index]:
            index += 1
            continue
        line = lines[index]
        atx = _ATX.match(line)
        if atx:
            candidates.append(
                HeadingCandidate(line_index=index, level=len(atx.group(1)), title=atx.group(2).strip(), kind="atx")
            )
            index += 1
            continue
        stripped = line.strip()
        if stripped and index + 1 < len(lines) and not in_fence[index + 1]:
            next_line = lines[index + 1]
            if _SETEXT_H1_UNDERLINE.match(next_line) and next_line.strip():
                candidates.append(HeadingCandidate(line_index=index, level=1, title=stripped, kind="setext"))
                index += 2
                continue
            if _SETEXT_H2_UNDERLINE.match(next_line) and next_line.strip():
                candidates.append(HeadingCandidate(line_index=index, level=2, title=stripped, kind="setext"))
                index += 2
                continue
        index += 1
    return candidates


def detect_rst_headings(lines: tuple[str, ...]) -> list[HeadingCandidate]:
    """RST：标题行后跟同长度（或更长）的标点下划线；层级按下划线字符首次出现顺序分配。"""
    candidates: list[HeadingCandidate] = []
    char_to_level: dict[str, int] = {}
    index = 0
    while index < len(lines):
        line = lines[index]
        stripped = line.strip()
        if stripped and index + 1 < len(lines):
            underline_char = _is_rst_underline(lines[index + 1], len(stripped))
            if underline_char is not None:
                if underline_char not in char_to_level:
                    char_to_level[underline_char] = len(char_to_level) + 1
                candidates.append(
                    HeadingCandidate(
                        line_index=index, level=char_to_level[underline_char], title=stripped, kind="rst"
                    )
                )
                index += 2
                continue
        index += 1
    return candidates


def detect_asciidoc_headings(lines: tuple[str, ...]) -> list[HeadingCandidate]:
    """AsciiDoc：`= Title` 是 0 级（文档标题），`==` 起为 1 级、2 级……"""
    candidates: list[HeadingCandidate] = []
    for index, line in enumerate(lines):
        match = _ASCIIDOC.match(line)
        if match:
            candidates.append(
                HeadingCandidate(line_index=index, level=len(match.group(1)), title=match.group(2).strip(), kind="asciidoc")
            )
    return candidates


def detect_numbered_chapter_headings(lines: tuple[str, ...]) -> list[HeadingCandidate]:
    """无标记语法的纯文本用：多语言编号章节标题。整行必须够短，排除正文假阳性。"""
    in_fence = compute_fence_flags(lines)
    candidates: list[HeadingCandidate] = []
    for index, line in enumerate(lines):
        if in_fence[index]:
            continue
        stripped = line.strip()
        if not stripped or len(stripped) > MAX_HEADING_LINE_LENGTH:
            continue
        for pattern in _NUMBERED_CHAPTER_PATTERNS:
            if pattern.match(stripped):
                candidates.append(HeadingCandidate(line_index=index, level=1, title=stripped, kind="numbered"))
                break
    return candidates


#: 文件扩展名 → 该格式使用哪些检测器（按优先级；数字章节检测总是附加运行，
#: 因为纯文本段落里也可能出现无标记语法的编号标题，例如 Markdown 文件正文中
#: 混用了「第一章」而没有用 `#`）。
_MARKDOWN_EXTENSIONS = frozenset({".md", ".markdown"})
_RST_EXTENSIONS = frozenset({".rst"})
_ASCIIDOC_EXTENSIONS = frozenset({".adoc", ".asciidoc"})


def detect_headings(lines: tuple[str, ...], extension: str) -> list[HeadingCandidate]:
    """按扩展名选择检测器组合，返回按行号排序、跨检测器互不重叠的边界列表。

    互不重叠：同一行只能被一种语法判定为标题——ATX/Setext/RST/AsciiDoc 检测器
    互斥（不同扩展名各自只跑一种标记语法），数字章节检测器与标记语法检测器
    如果都命中同一行，标记语法优先（因为它是显式声明的结构，不是启发式）。
    """
    ext = extension.lower()
    marked: list[HeadingCandidate] = []
    if ext in _MARKDOWN_EXTENSIONS:
        marked = detect_markdown_headings(lines)
    elif ext in _RST_EXTENSIONS:
        marked = detect_rst_headings(lines)
    elif ext in _ASCIIDOC_EXTENSIONS:
        marked = detect_asciidoc_headings(lines)

    marked_lines = {c.line_index for c in marked}
    numbered = [c for c in detect_numbered_chapter_headings(lines) if c.line_index not in marked_lines]

    combined = sorted([*marked, *numbered], key=lambda c: c.line_index)
    # 去重：同一行不应该出现两次（理论上 marked/numbered 已经互斥，这里是防御性保证）。
    seen_lines: set[int] = set()
    result: list[HeadingCandidate] = []
    for candidate in combined:
        if candidate.line_index in seen_lines:
            continue
        seen_lines.add(candidate.line_index)
        result.append(candidate)
    return result

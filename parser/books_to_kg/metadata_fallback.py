"""跨格式共享的确定性 metadata fallback：`metadata-fallback-v1`。

title 依次取显式 metadata、第一条 section heading、文件名 stem；author 缺失或空白写
`Unknown`；language 只有在规范化为合法 BCP 47 后才保留，否则写 `und`。

language 校验只挡明显伪造的标签（例如 4 字母主子标签，真实语言代码几乎不会用到这个
长度），不做完整 IANA subtag registry 校验——那需要打包一份不断变化的登记表，且不是
V1 需要的精度。
"""

from __future__ import annotations

import re

FALLBACK_VERSION = "metadata-fallback-v1"

UNKNOWN_AUTHOR = "Unknown"
UNDETERMINED_LANGUAGE = "und"

_PRIMARY_SUBTAG = re.compile(r"^[a-zA-Z]{2,3}$")
_SCRIPT_SUBTAG = re.compile(r"^[a-zA-Z]{4}$")
_REGION_SUBTAG = re.compile(r"^(?:[a-zA-Z]{2}|[0-9]{3})$")
_VARIANT_SUBTAG = re.compile(r"^(?:[a-zA-Z0-9]{5,8}|[0-9][a-zA-Z0-9]{3})$")
#: 单字符 extension/private-use singleton（例如 x-foo）；singleton 之后的内容不再校验
#: 结构，因为它按定义是自由扩展区。
_SINGLETON = re.compile(r"^[a-zA-Z]$")


def resolve_title(*, explicit: str | None, first_heading: str | None, filename_stem: str) -> str:
    if explicit and explicit.strip():
        return explicit.strip()
    if first_heading and first_heading.strip():
        return first_heading.strip()
    return filename_stem


def resolve_author(explicit: str | None) -> str:
    if explicit and explicit.strip():
        return explicit.strip()
    return UNKNOWN_AUTHOR


def resolve_language(explicit: str | None) -> str:
    if not explicit or not explicit.strip():
        return UNDETERMINED_LANGUAGE
    return normalize_bcp47_or_und(explicit.strip())


def normalize_bcp47_or_und(tag: str) -> str:
    subtags = tag.split("-")
    primary = subtags[0]
    if not _PRIMARY_SUBTAG.match(primary):
        return UNDETERMINED_LANGUAGE
    index = 1
    while index < len(subtags):
        subtag = subtags[index]
        if _SINGLETON.match(subtag):
            # extension/private-use 区：其余全部 subtag 交给该扩展自行定义，不再校验。
            return tag
        if not (_SCRIPT_SUBTAG.match(subtag) or _REGION_SUBTAG.match(subtag) or _VARIANT_SUBTAG.match(subtag)):
            return UNDETERMINED_LANGUAGE
        index += 1
    return tag

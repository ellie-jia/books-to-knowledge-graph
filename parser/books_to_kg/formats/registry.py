"""Format adapter registry。

只根据经过验证的 source format 选择 adapter；禁止 `try backend A; import 失败就换 B`。
未知格式抛出结构化 `UnsupportedFormatError`，调用方据此产出 `unsupported_format`
诊断，不静默忽略、不猜测。
"""

from __future__ import annotations

from books_to_kg.formats.docx import DocxAdapter
from books_to_kg.formats.epub import EpubAdapter
from books_to_kg.formats.html import HtmlAdapter
from books_to_kg.formats.pdf import PdfAdapter
from books_to_kg.formats.protocol import FormatAdapter, UnsupportedFormatError
from books_to_kg.formats.text import TextAdapter

_ADAPTERS: dict[str, FormatAdapter] = {
    "epub": EpubAdapter(),
    "text": TextAdapter(),
    "html": HtmlAdapter(),
    "docx": DocxAdapter(),
    "pdf": PdfAdapter(),
}


def known_source_formats() -> frozenset[str]:
    return frozenset(_ADAPTERS)


def get_adapter(source_format: str) -> FormatAdapter:
    adapter = _ADAPTERS.get(source_format)
    if adapter is None:
        raise UnsupportedFormatError(source_format)
    return adapter

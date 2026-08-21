"""Format adapter registry。

只根据经过验证的 source format 选择 adapter；禁止 `try backend A; import 失败就换 B`。
未知格式抛出结构化 `UnsupportedFormatError`，调用方据此产出 `unsupported_format`
诊断，不静默忽略、不猜测。
"""

from __future__ import annotations

from books_to_kg.formats.docx import DOCX_EXTENSIONS, DocxAdapter
from books_to_kg.formats.epub import EPUB_EXTENSIONS, EpubAdapter
from books_to_kg.formats.html import HTML_EXTENSIONS, HtmlAdapter
from books_to_kg.formats.pdf import PDF_EXTENSIONS, PdfAdapter
from books_to_kg.formats.protocol import FormatAdapter, UnsupportedFormatError
from books_to_kg.formats.text import TEXT_EXTENSIONS, TextAdapter

_ADAPTERS: dict[str, FormatAdapter] = {
    "epub": EpubAdapter(),
    "text": TextAdapter(),
    "html": HtmlAdapter(),
    "docx": DocxAdapter(),
    "pdf": PdfAdapter(),
}

#: 每个已注册 format 自己声明的扩展名——唯一事实来源，扫描器与 CLI 的格式检测都从这里派生，
#: 不各自维护一份可能漂移的扩展名清单。
_EXTENSION_TO_FORMAT: dict[str, str] = {
    **{ext: "epub" for ext in EPUB_EXTENSIONS},
    **{ext: "text" for ext in TEXT_EXTENSIONS},
    **{ext: "html" for ext in HTML_EXTENSIONS},
    **{ext: "docx" for ext in DOCX_EXTENSIONS},
    **{ext: "pdf" for ext in PDF_EXTENSIONS},
}


def known_source_formats() -> frozenset[str]:
    return frozenset(_ADAPTERS)


def known_eligible_extensions() -> frozenset[str]:
    """全部已注册 format 认领的扩展名；输入扫描器用它判定 `eligible_candidate`。"""
    return frozenset(_EXTENSION_TO_FORMAT)


def source_format_for_extension(extension: str) -> str | None:
    """扩展名（含前导点，大小写不敏感）→ 已注册的 source_format；未注册返回 None。

    返回 None 不是异常：RTF/MOBI/AZW 等格式被扫描器识别但没有 adapter，调用方据此归类为
    `unsupported_format`，不是"未知扩展名"——两者语义不同，不能用同一个错误路径处理。
    """
    return _EXTENSION_TO_FORMAT.get(extension.lower())


def get_adapter(source_format: str) -> FormatAdapter:
    adapter = _ADAPTERS.get(source_format)
    if adapter is None:
        raise UnsupportedFormatError(source_format)
    return adapter

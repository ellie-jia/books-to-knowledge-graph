"""Format adapter registry：按 source format 把不可信源文件转换成共同内部合同。

见 `books_to_kg.source_blocks` 的 `ExtractedDocument`/`SourceBlock`/`SourcePosition`。
"""

from __future__ import annotations

from books_to_kg.formats.protocol import FormatAdapter, UnsupportedFormatError
from books_to_kg.formats.registry import get_adapter, known_source_formats

__all__ = [
    "FormatAdapter",
    "UnsupportedFormatError",
    "get_adapter",
    "known_source_formats",
]

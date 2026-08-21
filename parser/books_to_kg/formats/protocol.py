"""Format adapter 接口。

adapter 只把经过验证的 source format 对应的不可信源文件转换成 `ExtractedDocument`；
不做本机依赖探测，不在导入失败时静默换后端——同一个 `source_format` 永远只有一个 adapter。
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol, runtime_checkable

from books_to_kg.config import ParserConfig
from books_to_kg.source_blocks import ExtractedDocument


@runtime_checkable
class FormatAdapter(Protocol):
    #: 与 `ExtractedDocument.source_format` 一致，registry 用它做唯一路由 key。
    source_format: str

    def extract(self, path: Path, config: ParserConfig) -> ExtractedDocument: ...


class UnsupportedFormatError(ValueError):
    """未知或未注册的 source format；不是"本机缺依赖"，两者不得混淆。"""

    def __init__(self, source_format: str) -> None:
        super().__init__(f"unsupported_format: {source_format}")
        self.source_format = source_format
        self.reason = "unsupported_format"

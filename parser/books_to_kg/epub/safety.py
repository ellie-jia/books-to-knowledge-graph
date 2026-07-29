"""归档与 XML 安全闸门。

工具在本地运行不代表可以无条件信任压缩包结构——zip bomb、超大成员、路径穿越和
XML 实体展开都会在解析开始前耗尽资源。错误信息只说明不支持，不提供绕过方式。
"""

from __future__ import annotations

import codecs
import posixpath
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from books_to_kg.config import ParserConfig

_DOCTYPE = re.compile(r"<!DOCTYPE", re.IGNORECASE)
_ENTITY = re.compile(r"<!ENTITY", re.IGNORECASE)

#: BOM 优先于声明——BOM 本身就决定了字节序，声明反而可能与之矛盾。
_BOM_ENCODINGS: tuple[tuple[bytes, str], ...] = (
    (codecs.BOM_UTF16_LE, "utf-16-le"),
    (codecs.BOM_UTF16_BE, "utf-16-be"),
    (codecs.BOM_UTF8, "utf-8-sig"),
)
_XML_DECLARED_ENCODING = re.compile(rb"""^<\?xml[^>]*?encoding=["']([\w.\-]+)["']""")


class ArchiveUnsafeError(RuntimeError):
    """输入归档或 XML 超出安全上限。"""


def assert_archive_safe(path: Path, config: ParserConfig) -> None:
    with zipfile.ZipFile(path) as zf:
        infos = zf.infolist()

        if len(infos) > config.max_archive_entries:
            raise ArchiveUnsafeError(
                f"归档条目数 {len(infos)} 超过上限 {config.max_archive_entries}"
            )

        total = 0
        seen_names: set[str] = set()
        for info in infos:
            name = info.filename
            if name.startswith("/") or posixpath.isabs(name) or ".." in name.split("/"):
                raise ArchiveUnsafeError(f"非法成员路径：{name!r}")

            normalized_name = posixpath.normpath(name)
            if normalized_name in seen_names:
                raise ArchiveUnsafeError(f"归档包含重复成员：{normalized_name}")
            seen_names.add(normalized_name)

            if info.file_size > config.max_entry_uncompressed_bytes:
                raise ArchiveUnsafeError(
                    f"单文件解压后 {info.file_size} 字节，超过上限 "
                    f"{config.max_entry_uncompressed_bytes}：{name}"
                )

            if info.compress_size > 0:
                ratio = info.file_size / info.compress_size
                if ratio > config.max_compression_ratio:
                    raise ArchiveUnsafeError(
                        f"压缩比 {ratio:.0f}:1 超过上限 "
                        f"{config.max_compression_ratio:.0f}：{name}"
                    )

            total += info.file_size

        if total > config.max_total_uncompressed_bytes:
            raise ArchiveUnsafeError(
                f"解压总大小 {total} 字节，超过上限 {config.max_total_uncompressed_bytes}"
            )


def _decode_for_scanning(data: bytes) -> str:
    """按 BOM 或 XML 声明解码，仅供下面的 DOCTYPE/ENTITY 安全扫描使用。

    UTF-16 编码的 XML 里，ASCII 字符之间插着空字节：`<!DOCTYPE` 在 UTF-16LE 下是
    `3c 00 21 00 44 00 ...`，纯字节正则永远找不到它，扫描形同虚设——EPUB 明确允许
    内容用 UTF-16（见 container.py 的 `decode_xml`），这不是可以忽略的边缘情况。
    解码失败一律按不安全处理：扫不清楚就不该放行，不能默默退回不扫描直接解析。
    """
    for bom, encoding in _BOM_ENCODINGS:
        if data.startswith(bom):
            break
    else:
        declared = _XML_DECLARED_ENCODING.match(data)
        encoding = declared.group(1).decode("ascii", errors="replace").lower() if declared else "utf-8"

    try:
        return data.decode(encoding)
    except (UnicodeDecodeError, LookupError) as error:
        raise ArchiveUnsafeError(f"无法解码 XML 以进行安全扫描（{encoding}）：{error}") from error


def safe_fromstring(data: bytes) -> ElementTree.Element:
    """解析 XML，拒绝 DOCTYPE 与实体声明。

    ElementTree 默认不解析外部实体，但内部实体仍可构造指数级展开。
    EPUB 的 OPF 与 NCX 都不需要 DOCTYPE，直接拒绝最简单也最稳妥。

    **扫描解码后的全部文本**，不只前若干字节、也不在原始字节上用 ASCII 正则扫描——
    一段足够长的注释就能把声明推到任何偏移之后，UTF-16 编码则会让字节级正则整体失效
    （见 `_decode_for_scanning`）。这些文件已经受 `assert_archive_safe` 的单文件大小
    上限约束，全量扫描没有代价。解析本身仍交给 `ElementTree.fromstring` 处理原始字节，
    保留其自身更完整的编码探测，解码只用于安全扫描这一步。
    """
    text = _decode_for_scanning(data)
    if _DOCTYPE.search(text) or _ENTITY.search(text):
        raise ArchiveUnsafeError("XML 含 DOCTYPE 或实体声明，不予解析")
    return ElementTree.fromstring(data)

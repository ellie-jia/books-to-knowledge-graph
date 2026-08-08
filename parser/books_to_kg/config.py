"""Parser 配置与 fingerprint。

规格 §8.2：覆盖率阈值、最低段落数和最低字符数必须写入 parser config 并进入
parser fingerprint，不允许是运行时隐式默认值。
"""

from __future__ import annotations

import hashlib
import sys
from dataclasses import asdict, dataclass

from books_to_kg.canonical import dumps

#: 解析器代码版本。任何影响输出的实现改动都必须递增。
PARSER_CODE_VERSION = "1.2.0"

#: anchors.json / chapters.json / paragraphs.jsonl 的结构版本。
ANCHOR_SCHEMA_VERSION = 1

#: Book Package 结构版本，写入 manifest.bookPackageSchemaVersion。
BOOK_PACKAGE_SCHEMA_VERSION = 3


@dataclass(frozen=True)
class ParserConfig:
    """全部影响输出的可调项。改任何一项都会改变 fingerprint。"""

    #: 文本规范化形式。NFC 保留原文外观；不使用 NFKC，那会改写原文。
    unicode_normalization: str = "NFC"
    #: 唯一允许的解析后端标识。规格要求同一 fingerprint 只对应一个后端。
    extraction_backend: str = "stdlib-zipfile-elementtree-htmlparser"
    #: 段落最短字符数，低于此值的 block 视为噪声不成段。
    min_paragraph_characters: int = 2
    #: 整本书最少段落数，挡住"只提取到目录或封面"。
    min_paragraph_count: int = 50
    #: 整本书最少正文字符数。
    min_body_character_count: int = 20000
    #: nav 区间必须覆盖的正文字符比例下限。
    min_nav_coverage_ratio: float = 0.6
    #: 章节最少段落数。规格要求每个规范化章节至少 1 段。
    min_chapter_paragraphs: int = 1
    #: 归档安全上限。用户提供的 EPUB 是不可信输入，即使工具在本地运行。
    max_archive_entries: int = 5000
    max_entry_uncompressed_bytes: int = 50 * 1024 * 1024
    max_total_uncompressed_bytes: int = 300 * 1024 * 1024
    max_compression_ratio: float = 200.0
    text_unit_contract: str = "unicode-scalar-v1"
    max_paragraph_unicode_scalars: int = 12_000
    max_paragraph_utf8_bytes: int = 36_000


DEFAULT_PARSER_CONFIG = ParserConfig()


def fingerprint_payload(config: ParserConfig) -> dict:
    """产生并持久化的完整 Parser 历史描述；它本身就是 fingerprint 输入。"""
    # JSON descriptor 是跨语言合同；Python 的 json 会把 200.0 写成 `200.0`，而
    # TypeScript 解析为 number 后 canonical JSON 是 `200`。先把整数浮点归一为 int，
    # 保证两端从持久化 descriptor 重算相同 hash。
    normalization_config = {
        key: int(value) if isinstance(value, float) and value.is_integer() else value
        for key, value in asdict(config).items()
    }
    config_digest = hashlib.sha256(dumps(normalization_config).encode("utf-8")).hexdigest()
    return {
        "parserCodeVersion": PARSER_CODE_VERSION,
        "anchorSchemaVersion": ANCHOR_SCHEMA_VERSION,
        "bookPackageSchemaVersion": BOOK_PACKAGE_SCHEMA_VERSION,
        "parserConfigHash": f"cfg_{config_digest[:12]}",
        "extractionBackend": config.extraction_backend,
        "normalizationConfig": normalization_config,
        # Parser 依赖 html.parser、ElementTree 和 zipfile，补丁版本可能改变解析行为，
        # 因此取完整 patch 版本。Resolver 只用 hashing 与集合运算，那边取到 minor 即可。
        "pythonVersion": (
            f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
        ),
        "unicodeVersion": __import__("unicodedata").unidata_version,
    }


def parser_fingerprint(config: ParserConfig) -> str:
    digest = hashlib.sha256(dumps(fingerprint_payload(config)).encode("utf-8")).hexdigest()
    return f"parser_{digest[:12]}"


def parser_descriptor(config: ParserConfig) -> dict:
    """返回产生 fingerprint 的同一 canonical payload，绝不从以后运行时反推。"""
    payload = fingerprint_payload(config)
    return {**payload, "parserFingerprint": parser_fingerprint(config)}

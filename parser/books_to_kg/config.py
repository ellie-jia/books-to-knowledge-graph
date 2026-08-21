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
BOOK_PACKAGE_SCHEMA_VERSION = 4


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


@dataclass(frozen=True)
class PdfParserConfig:
    """带文本层 PDF 的完整可调项。刻意与 `ParserConfig` 分开：PDF 没有 EPUB 的
    nav/archive 概念，`ParserConfig` 也没有 PDF 的逐页资源预算——共用一个 dataclass
    会让每个格式的 formatConfig 都背上其他格式的无关字段。
    """

    unicode_normalization: str = "NFC"
    extraction_backend: str = "pypdf-v1"
    min_paragraph_characters: int = 2
    min_paragraph_count: int = 50
    min_body_character_count: int = 20_000
    min_chapter_paragraphs: int = 1
    text_unit_contract: str = "unicode-scalar-v1"
    max_paragraph_unicode_scalars: int = 12_000
    max_paragraph_utf8_bytes: int = 36_000
    #: 不可信 PDF 的读取前/读取后资源预算，均进入 fingerprint（规格 §8.2 决策 137）。
    #: 构造 PdfReader 前先查这一项。
    max_source_bytes: int = 200 * 1024 * 1024
    #: 读 trailer 后、抽取页面前查（trailer `/Size`，即间接对象数的声明上限）。
    max_pdf_indirect_objects: int = 500_000
    max_pdf_pages: int = 5_000
    #: 每页抽取后立即查。
    max_extracted_characters_per_page: int = 200_000
    max_extracted_characters_total: int = 50_000_000
    #: Compiler 的 parser worker 用同一个值设置子进程 wall-clock 超时（另加固定
    #: shutdown grace，见 packages/compiler/src/workflow/parser-worker.ts）。
    parser_timeout_seconds: int = 120
    #: 空白页（无文字展示算子）占全书页数的比例上限。聚合段落/字符阈值可能被少数
    #: 真正有正文的页面撑过，掩盖"大部分页面其实是扫描图片"——这项独立于聚合阈值，
    #: 按页数比例衡量。超过判定 degraded（Task 7 §8.1 "PDF 检查页面文本覆盖与空页比例"）。
    max_pdf_blank_page_ratio: float = 0.5


DEFAULT_PDF_PARSER_CONFIG = PdfParserConfig()

AnyParserConfig = ParserConfig | PdfParserConfig


def default_parser_config_for_format(source_format: str) -> AnyParserConfig:
    """`source_format` → 该格式的默认配置对象。目前只有 PDF 有自己的
    `PdfParserConfig`（逐页资源预算等 PDF-only 字段）；其余已注册格式共用
    `ParserConfig`。pipeline.py 与 cli.py 都从这里取值，不各自维护一份映射。"""
    if source_format == "pdf":
        return DEFAULT_PDF_PARSER_CONFIG
    return DEFAULT_PARSER_CONFIG


def fingerprint_payload(config: AnyParserConfig, *, source_format: str, parser_profile: str) -> dict:
    """产生并持久化的完整 Parser 历史描述；它本身就是 fingerprint 输入。

    `source_format`/`parser_profile` 都来自调用方的 format adapter（例如
    `books_to_kg.formats.epub.SOURCE_FORMAT`/`PARSER_PROFILE`），不是 `ParserConfig` 的
    可调字段——它们标识"用哪个 adapter"，不是"这个 adapter 怎么调"。`formatConfig` 只是
    当前唯一已知格式（EPUB）的完整可调项；非 EPUB adapter 落地时会有自己的 config 形状，
    不强迫共享这些 EPUB-only 字段。
    """
    # JSON descriptor 是跨语言合同；Python 的 json 会把 200.0 写成 `200.0`，而
    # TypeScript 解析为 number 后 canonical JSON 是 `200`。先把整数浮点归一为 int，
    # 保证两端从持久化 descriptor 重算相同 hash。
    format_config = {
        "sourceFormat": source_format,
        **{
            key: int(value) if isinstance(value, float) and value.is_integer() else value
            for key, value in asdict(config).items()
        },
    }
    config_digest = hashlib.sha256(dumps(format_config).encode("utf-8")).hexdigest()
    return {
        "parserCodeVersion": PARSER_CODE_VERSION,
        "anchorSchemaVersion": ANCHOR_SCHEMA_VERSION,
        "bookPackageSchemaVersion": BOOK_PACKAGE_SCHEMA_VERSION,
        "sourceFormat": source_format,
        "parserProfile": parser_profile,
        "parserConfigHash": f"cfg_{config_digest[:12]}",
        "extractionBackend": config.extraction_backend,
        "formatConfig": format_config,
        # Parser 依赖 html.parser、ElementTree 和 zipfile，补丁版本可能改变解析行为，
        # 因此取完整 patch 版本。Resolver 只用 hashing 与集合运算，那边取到 minor 即可。
        "pythonVersion": (
            f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
        ),
        "unicodeVersion": __import__("unicodedata").unidata_version,
    }


def parser_fingerprint(config: AnyParserConfig, *, source_format: str, parser_profile: str) -> str:
    payload = fingerprint_payload(config, source_format=source_format, parser_profile=parser_profile)
    digest = hashlib.sha256(dumps(payload).encode("utf-8")).hexdigest()
    return f"parser_{digest[:12]}"


def parser_descriptor(config: AnyParserConfig, *, source_format: str, parser_profile: str) -> dict:
    """返回产生 fingerprint 的同一 canonical payload，绝不从以后运行时反推。"""
    payload = fingerprint_payload(config, source_format=source_format, parser_profile=parser_profile)
    fingerprint = hashlib.sha256(dumps(payload).encode("utf-8")).hexdigest()
    return {**payload, "parserFingerprint": f"parser_{fingerprint[:12]}"}

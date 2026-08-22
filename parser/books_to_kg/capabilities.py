"""每个已知 source format 的解析能力：available、完整 descriptor、blocked reason。

只读 `formats.registry` 已经注册了哪些 adapter——同一份 locked venv 里这是静态事实，不需要
真的尝试解析什么文件来验证，也不探测可选依赖、不安装任何东西、不询问用户。`parserProfile`
永远从对应 descriptor 里复制而来，不独立声明，避免两者漂移出不一致。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.config import default_parser_config_for_format, parser_descriptor
from books_to_kg.formats.registry import get_adapter, known_source_formats

#: 完整 source_format 词汇表：已注册的 5 个 adapter + 已识别但未启用 adapter 的 2 个，
#: 与 packages/schema/src/book-package.ts 的 sourceFormatSchema 枚举保持一致。
ALL_SOURCE_FORMATS: tuple[str, ...] = ("epub", "pdf", "docx", "html", "text", "rtf", "calibre_ebook")

#: 已识别但未注册 adapter 的格式各自的阻断原因——产品范围内已知的限制，不是探测失败。
_UNAVAILABLE_REASONS: dict[str, str] = {
    "rtf": "format_not_enabled",
    "calibre_ebook": "external_converter_required",
}


@dataclass(frozen=True)
class FormatCapability:
    source_format: str
    available: bool
    parser_profile: str | None
    descriptor: dict | None
    blocked_reason: str | None
    parser_timeout_seconds: int | None


def _capability_for(source_format: str) -> FormatCapability:
    if source_format not in known_source_formats():
        return FormatCapability(
            source_format=source_format,
            available=False,
            parser_profile=None,
            descriptor=None,
            blocked_reason=_UNAVAILABLE_REASONS.get(source_format, "format_not_enabled"),
            parser_timeout_seconds=None,
        )

    adapter = get_adapter(source_format)
    config = default_parser_config_for_format(source_format)
    descriptor = parser_descriptor(config, source_format=source_format, parser_profile=adapter.parser_profile)
    return FormatCapability(
        source_format=source_format,
        available=True,
        parser_profile=descriptor["parserProfile"],
        descriptor=descriptor,
        blocked_reason=None,
        parser_timeout_seconds=getattr(config, "parser_timeout_seconds", None),
    )


def build_capabilities_report() -> dict:
    """`parser-capabilities --json` 的完整确定性 payload；不写生成时间——这是查询命令，
    不是运行记录，与 `parser-fingerprint`/`resolver-fingerprint` 同类。"""
    capabilities = {fmt: _capability_for(fmt) for fmt in ALL_SOURCE_FORMATS}
    return {
        "schemaVersion": 1,
        "formats": {
            fmt: {
                "available": cap.available,
                "parserProfile": cap.parser_profile,
                "descriptor": cap.descriptor,
                "blockedReason": cap.blocked_reason,
                "parserTimeoutSeconds": cap.parser_timeout_seconds,
            }
            for fmt, cap in capabilities.items()
        },
    }

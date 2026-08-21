import pytest

from books_to_kg.formats.epub import EpubAdapter
from books_to_kg.formats.protocol import UnsupportedFormatError
from books_to_kg.formats.registry import get_adapter, known_source_formats, source_format_for_extension


def test_epub_is_registered():
    adapter = get_adapter("epub")
    assert isinstance(adapter, EpubAdapter)
    assert adapter.source_format == "epub"


def test_known_source_formats_includes_epub():
    assert "epub" in known_source_formats()


def test_unknown_format_raises_structured_unsupported_format_error():
    with pytest.raises(UnsupportedFormatError) as excinfo:
        get_adapter("mobi")
    assert excinfo.value.source_format == "mobi"
    assert excinfo.value.reason == "unsupported_format"


def test_registry_never_falls_back_between_adapters():
    """registry 只按 source_format 做唯一路由；同一个 format 必须每次拿到同一个 adapter 类型。"""
    first = get_adapter("epub")
    second = get_adapter("epub")
    assert type(first) is type(second)


@pytest.mark.parametrize(
    "extension,expected_format",
    [
        (".epub", "epub"),
        (".txt", "text"),
        (".markdown", "text"),
        (".rst", "text"),
        (".adoc", "text"),
        (".html", "html"),
        (".htm", "html"),
        (".xhtml", "html"),
        (".docx", "docx"),
        (".pdf", "pdf"),
        (".EPUB", "epub"),  # 扩展名比较必须大小写不敏感
    ],
)
def test_source_format_for_extension_covers_every_registered_adapter(extension, expected_format):
    assert source_format_for_extension(extension) == expected_format


def test_source_format_for_extension_returns_none_for_unregistered_extensions():
    """rtf/mobi/azw 等被扫描器识别但没有 adapter；不是"未知扩展名"，返回 None 让调用方
    自行归类为 unsupported_format，不得抛异常中断整批扫描。"""
    assert source_format_for_extension(".rtf") is None
    assert source_format_for_extension(".mobi") is None
    assert source_format_for_extension(".azw3") is None
    assert source_format_for_extension(".jpg") is None


def test_every_known_source_format_has_at_least_one_mapped_extension():
    """防止漂移：registry 注册的每个 format 都必须能通过某个扩展名反查到。"""
    from books_to_kg.formats.registry import _EXTENSION_TO_FORMAT

    assert set(_EXTENSION_TO_FORMAT.values()) == known_source_formats()

import pytest

from books_to_kg.formats.epub import EpubAdapter
from books_to_kg.formats.protocol import UnsupportedFormatError
from books_to_kg.formats.registry import get_adapter, known_source_formats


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

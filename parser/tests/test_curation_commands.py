import json
from pathlib import Path

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.curation.commands import LockInternalError, run_lock_internal
from books_to_kg.curation.source_hints import SourceHintError
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub, with_verdict
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG, resolver_fingerprint
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

CURRENT_RESOLVER_FINGERPRINT = resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)


def _write_ready_package(tmp_path: Path, book_key: str = "sample") -> Path:
    source = build_epub(
        tmp_path / "book.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段正文，介绍背景。", "第二段正文，给出定义。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第三段正文，说明步骤。",)),
        ],
        nav_points=[
            NavPoint(label="第一章 引言", target="text/ch01.xhtml"),
            NavPoint(label="第二章 方法", target="text/ch02.xhtml"),
        ],
    )
    result = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
    result = with_verdict(result, "ready", None)
    compiled_root = tmp_path / "compiled"
    write_book_package(compiled_root / "books" / book_key, result)
    return compiled_root


def _manifest_bytes(
    book_key: str,
    *,
    resolver_fp: str = CURRENT_RESOLVER_FINGERPRINT,
    chapter_hint: str = "第一章 引言",
    range_hint: str = "p001-p001",
    quote_hint: str = "介绍背景",
    label: str = "intro",
) -> bytes:
    return json.dumps(
        {
            "schemaVersion": 1,
            "bookKey": book_key,
            "bookMapFingerprint": f"sha256:{'a' * 64}",
            "bookMapFileSha256": f"sha256:{'b' * 64}",
            "anchorResolverFingerprint": resolver_fp,
            "sources": [
                {
                    "label": label,
                    "chapterHint": chapter_hint,
                    "rangeHint": range_hint,
                    "quoteHint": quote_hint,
                }
            ],
        }
    ).encode("utf-8")


def test_create_lock_for_a_fresh_book(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    result = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=_manifest_bytes("sample"),
        previous_lock_path=None,
    )
    assert result.isolated_labels == ()
    assert set(result.lock.keys()) == {"intro"}
    assert result.lock["intro"]["migration"]["status"] == "unchanged"


def test_migrate_lock_when_previous_lock_exists_and_content_is_unchanged(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    first = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=_manifest_bytes("sample"),
        previous_lock_path=None,
    )
    previous_lock_path = tmp_path / "anchors.lock.json"
    previous_lock_path.write_text(json.dumps(first.lock), encoding="utf-8")

    second = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=_manifest_bytes("sample"),
        previous_lock_path=previous_lock_path,
    )
    assert second.lock["intro"]["migration"]["status"] == "unchanged"
    assert second.isolated_labels == ()


def test_two_valid_labels_produce_two_lock_entries(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    manifest = json.dumps(
        {
            "schemaVersion": 1,
            "bookKey": "sample",
            "bookMapFingerprint": f"sha256:{'a' * 64}",
            "bookMapFileSha256": f"sha256:{'b' * 64}",
            "anchorResolverFingerprint": CURRENT_RESOLVER_FINGERPRINT,
            "sources": [
                {
                    "label": "intro",
                    "chapterHint": "第一章 引言",
                    "rangeHint": "p001-p001",
                    "quoteHint": "介绍背景",
                },
                {
                    "label": "method",
                    "chapterHint": "第二章 方法",
                    "rangeHint": "p001-p001",
                    "quoteHint": "说明步骤",
                },
            ],
        }
    ).encode("utf-8")
    result = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=manifest,
        previous_lock_path=None,
    )
    assert set(result.lock.keys()) == {"intro", "method"}


def test_bad_hint_raises_a_source_hint_error(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    with pytest.raises(SourceHintError):
        run_lock_internal(
            compiled_root=compiled_root,
            book_key="sample",
            source_manifest_bytes=_manifest_bytes("sample", chapter_hint="不存在的章节"),
            previous_lock_path=None,
        )


def test_stale_resolver_fingerprint_is_rejected_before_lock_creation(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    with pytest.raises(SourceHintError, match="anchorResolverFingerprint"):
        run_lock_internal(
            compiled_root=compiled_root,
            book_key="sample",
            source_manifest_bytes=_manifest_bytes("sample", resolver_fp="resolver_000000000000"),
            previous_lock_path=None,
        )


def test_confirm_without_a_previous_lock_is_rejected(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    with pytest.raises(LockInternalError):
        run_lock_internal(
            compiled_root=compiled_root,
            book_key="sample",
            source_manifest_bytes=_manifest_bytes("sample"),
            previous_lock_path=None,
            confirmed_labels=frozenset({"intro"}),
        )


def test_confirm_promotes_only_the_named_isolated_label(tmp_path):
    compiled_root = _write_ready_package(tmp_path)
    first = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=_manifest_bytes("sample"),
        previous_lock_path=None,
    )
    previous_lock_path = tmp_path / "anchors.lock.json"
    previous_lock_path.write_text(json.dumps(first.lock), encoding="utf-8")

    # 手工把 intro 标记为 changed，模拟一次隔离——之后必须显式 --confirm 才能重新提升。
    isolated = dict(first.lock)
    isolated["intro"] = {
        **isolated["intro"],
        "migration": {**isolated["intro"]["migration"], "status": "changed"},
    }
    previous_lock_path.write_text(json.dumps(isolated), encoding="utf-8")

    confirmed = run_lock_internal(
        compiled_root=compiled_root,
        book_key="sample",
        source_manifest_bytes=_manifest_bytes("sample"),
        previous_lock_path=previous_lock_path,
        confirmed_labels=frozenset({"intro"}),
    )
    assert confirmed.lock["intro"]["migration"]["status"] == "unchanged"
    assert confirmed.isolated_labels == ()

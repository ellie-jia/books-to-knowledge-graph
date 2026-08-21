import pytest

from books_to_kg.anchors import Anchor
from books_to_kg.curation.book_package import CurationBookPackage, CurationChapter
from books_to_kg.curation.source_hints import (
    BookMapSource,
    SourceHintError,
    parse_validated_source_manifest,
    resolve_source_hints,
    resolve_validated_source_manifest,
)
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG, resolver_fingerprint
from books_to_kg.source_blocks import SourcePosition


def _anchor(anchor_id: str, chapter_key: str, paragraph_order: int, text: str) -> Anchor:
    href = f"text/{chapter_key}.xhtml"
    return Anchor(
        anchor_id=anchor_id,
        document_ref=href,
        source_position=SourcePosition(kind="epub", payload={"href": href, "fragment": None}),
        text_hash=f"sha256:{'0' * 63}1",
        occurrence_index=0,
        previous_hash=None,
        next_hash=None,
        chapter_key=chapter_key,
        paragraph_order=paragraph_order,
        text=text,
    )


def _package() -> CurationBookPackage:
    # ch00 先占两段，让 ch01 的全书 paragraph_order 不从 1 开始——用来证明 pNNN
    # 是章节内局部索引，不是全书 paragraph_order。
    ch00_anchors = (
        _anchor("pa_c00a", "ch00", 1, "占位章节第一段。"),
        _anchor("pa_c00b", "ch00", 2, "占位章节第二段。"),
    )
    ch01_anchors = (
        _anchor("pa_c01a", "ch01", 3, "第一段正文，介绍背景。"),
        _anchor("pa_c01b", "ch01", 4, "第二段正文，给出定义。"),
    )
    ch02_anchors = (_anchor("pa_c02a", "ch02", 5, "第三段正文，说明步骤一。"),)
    chapters = (
        CurationChapter(chapter_key="ch00", title="占位章节", order=1, anchors=ch00_anchors),
        CurationChapter(chapter_key="ch01", title="第1章 引言", order=2, anchors=ch01_anchors),
        CurationChapter(chapter_key="ch02", title="第二章：方法！", order=3, anchors=ch02_anchors),
    )
    return CurationBookPackage(
        manifest={"bookKey": "sample"},
        chapters=chapters,
        anchors=ch00_anchors + ch01_anchors + ch02_anchors,
    )


def test_exact_chapter_title_and_range_resolves_two_anchors():
    sources = (
        BookMapSource(
            label="intro", chapter_hint="第1章 引言", range_hint="p001-p002", quote_hint="介绍背景"
        ),
    )
    declarations = resolve_source_hints(_package(), sources)
    assert len(declarations) == 1
    assert declarations[0].anchor_ids == ("pa_c01a", "pa_c01b")
    assert declarations[0].label == "intro"


def test_range_p001_selects_the_first_anchor_of_the_chapter_even_though_its_global_paragraph_order_is_not_one():
    sources = (
        BookMapSource(label="intro", chapter_hint="第1章 引言", range_hint="p001-p001", quote_hint="介绍背景"),
    )
    declarations = resolve_source_hints(_package(), sources)
    assert declarations[0].anchor_ids == ("pa_c01a",)
    # 确认这一段全书 paragraph_order 确实不是 1——否则这条测试测不出局部索引在起作用
    assert _package().chapters[1].anchors[0].paragraph_order == 3


def test_nfkc_equivalent_chapter_title_resolves():
    # 全角数字与全角空格，NFKC 规范化后应与真实标题「第1章 引言」等价。
    sources = (
        BookMapSource(
            label="intro", chapter_hint="第１章　引言", range_hint="p001-p001", quote_hint="介绍背景"
        ),
    )
    declarations = resolve_source_hints(_package(), sources)
    assert declarations[0].anchor_ids == ("pa_c01a",)


def test_unknown_chapter_title_raises_explicitly():
    sources = (
        BookMapSource(label="x", chapter_hint="不存在的章节标题", range_hint="p001-p001", quote_hint="任意"),
    )
    with pytest.raises(SourceHintError, match="chapterHint"):
        resolve_source_hints(_package(), sources)


def test_two_normalized_identical_chapter_titles_are_ambiguous():
    anchors = (_anchor("pa_x", "chx", 1, "占位正文。"),)
    chapters = (
        CurationChapter(chapter_key="ch-a", title="Method", order=1, anchors=anchors),
        CurationChapter(chapter_key="ch-b", title="METHOD", order=2, anchors=anchors),
    )
    package = CurationBookPackage(manifest={"bookKey": "sample"}, chapters=chapters, anchors=anchors)
    sources = (BookMapSource(label="x", chapter_hint="method", range_hint="p001-p001", quote_hint="占位"),)
    with pytest.raises(SourceHintError, match="唯一命中"):
        resolve_source_hints(package, sources)


def test_punctuation_distinct_chapter_titles_do_not_collapse_to_one_match():
    # 「第二章：方法！」与假想的「第二章 方法」不应被规范化成同一个 key——
    # 章节标题匹配保留标点，只做 NFKC/casefold/空白折叠。
    sources = (
        BookMapSource(
            label="step1", chapter_hint="第二章：方法！", range_hint="p001-p001", quote_hint="步骤一"
        ),
    )
    declarations = resolve_source_hints(_package(), sources)
    assert declarations[0].anchor_ids == ("pa_c02a",)

    sources_without_punctuation = (
        BookMapSource(label="step1", chapter_hint="第二章 方法", range_hint="p001-p001", quote_hint="步骤一"),
    )
    with pytest.raises(SourceHintError, match="chapterHint"):
        resolve_source_hints(_package(), sources_without_punctuation)


def test_range_p000_is_rejected():
    sources = (BookMapSource(label="x", chapter_hint="第1章 引言", range_hint="p000-p001", quote_hint="介绍背景"),)
    with pytest.raises(SourceHintError, match="rangeHint"):
        resolve_source_hints(_package(), sources)


def test_range_end_before_start_is_rejected():
    sources = (BookMapSource(label="x", chapter_hint="第1章 引言", range_hint="p002-p001", quote_hint="介绍背景"),)
    with pytest.raises(SourceHintError, match="rangeHint"):
        resolve_source_hints(_package(), sources)


def test_range_outside_chapter_is_rejected():
    # 第1章 引言只有 2 段
    sources = (BookMapSource(label="x", chapter_hint="第1章 引言", range_hint="p001-p003", quote_hint="介绍背景"),)
    with pytest.raises(SourceHintError, match="rangeHint"):
        resolve_source_hints(_package(), sources)


def test_range_cannot_leak_into_the_next_chapter():
    # ch02（第二章：方法！）紧随 ch01 之后，全书顺序上 ch02 的锚点确实排在 ch01 之后，
    # 但 ch01 只有 2 段——请求 p001-p003 不应该悄悄拿到 ch02 的第一段。
    sources = (BookMapSource(label="x", chapter_hint="第1章 引言", range_hint="p001-p003", quote_hint="步骤一"),)
    with pytest.raises(SourceHintError, match="rangeHint"):
        resolve_source_hints(_package(), sources)


def test_quote_hint_absent_from_selected_span_is_rejected():
    sources = (
        BookMapSource(
            label="x", chapter_hint="第1章 引言", range_hint="p001-p002", quote_hint="完全不存在的引用"
        ),
    )
    with pytest.raises(SourceHintError, match="quoteHint"):
        resolve_source_hints(_package(), sources)


def test_punctuation_only_quote_hint_is_rejected():
    sources = (BookMapSource(label="x", chapter_hint="第1章 引言", range_hint="p001-p002", quote_hint="，。！"),)
    with pytest.raises(SourceHintError, match="quoteHint"):
        resolve_source_hints(_package(), sources)


def _valid_manifest_json(anchor_resolver_fingerprint: str) -> bytes:
    import json

    return json.dumps(
        {
            "schemaVersion": 1,
            "bookKey": "sample",
            "bookMapFingerprint": f"sha256:{'a' * 64}",
            "bookMapFileSha256": f"sha256:{'b' * 64}",
            "anchorResolverFingerprint": anchor_resolver_fingerprint,
            "sources": [
                {
                    "label": "intro",
                    "chapterHint": "第1章 引言",
                    "rangeHint": "p001-p001",
                    "quoteHint": "介绍背景",
                }
            ],
        }
    ).encode("utf-8")


def test_json_root_that_is_not_an_object_is_rejected_explicitly():
    with pytest.raises(SourceHintError, match="JSON object"):
        parse_validated_source_manifest(b"[1, 2, 3]", "sample")


def test_manifest_with_stale_resolver_fingerprint_is_rejected_before_resolution():
    manifest = parse_validated_source_manifest(_valid_manifest_json("resolver_000000000000"), "sample")
    assert manifest.anchor_resolver_fingerprint != resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    with pytest.raises(SourceHintError, match="anchorResolverFingerprint"):
        resolve_validated_source_manifest(_package(), manifest)


def test_manifest_with_current_resolver_fingerprint_resolves():
    manifest = parse_validated_source_manifest(
        _valid_manifest_json(resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)), "sample"
    )
    declarations = resolve_validated_source_manifest(_package(), manifest)
    assert declarations[0].anchor_ids == ("pa_c01a",)


def test_manifest_book_key_mismatch_is_rejected():
    with pytest.raises(SourceHintError, match="bookKey"):
        parse_validated_source_manifest(_valid_manifest_json("resolver_000000000000"), "other-book")

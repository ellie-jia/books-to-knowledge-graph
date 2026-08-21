import pytest

from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.lock import (
    SourceLabelDeclaration,
    create_lock,
    migrate_lock,
    read_lock,
    write_lock,
)
from books_to_kg.source_blocks import SourcePosition

# 合法的 64 位 hex：Step 6 的 golden 会把 Python 写出的 lock 交给 Zod 解析，
# `sha256:old` 这种占位串不满足 hash 合同，会在跨语言合同上直接失败。
OLD_SHA, NEW_SHA = f"sha256:{'a1' * 32}", f"sha256:{'b2' * 32}"
OLD_FP, NEW_FP = "parser_old0000000", "parser_new0000000"


def _paragraph(href: str, chapter_key: str, text: str) -> ParagraphInput:
    return ParagraphInput(
        document_ref=href,
        chapter_key=chapter_key,
        text=text,
        source_position=SourcePosition(kind="epub", payload={"href": href, "fragment": None}),
    )


def _build(*texts, href="text/a.xhtml"):
    return build_anchors(tuple(_paragraph(href, "ch01", text) for text in texts))


def _declaration(anchors, start=0, end=None, label="deadlock", quote_hint=None):
    span = anchors[start : (end if end is not None else start + 1)]
    return SourceLabelDeclaration(
        label=label,
        anchor_ids=tuple(a.anchor_id for a in span),
        quote_hint=quote_hint if quote_hint is not None else span[0].text[:20],
    )


def _create(anchors, declarations):
    return create_lock(
        declarations, anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )


def test_create_lock_stores_confirmed_fingerprints():
    anchors = _build("甲乙丙。", "丁戊己。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    entry = lock["deadlock"]
    assert [a["anchorId"] for a in entry["confirmed"]["anchors"]] == [
        anchors[0].anchor_id, anchors[1].anchor_id
    ]
    assert entry["confirmed"]["anchors"][0]["textHash"] == anchors[0].text_hash
    assert entry["migration"]["status"] == "unchanged"
    assert len(entry["migration"]["anchorOutcomes"]) == 2
    assert entry["migration"]["anchorResolverFingerprint"].startswith("resolver_")


def test_create_lock_rejects_a_quote_hint_that_is_not_in_the_span():
    """首次确认也必须过交叉校验；错误引文不该被固化成 confirmed。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    lying = SourceLabelDeclaration(
        label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="这句话不在原文里"
    )
    with pytest.raises(LockError, match="quoteHint"):
        _create(anchors, [lying])


def test_create_lock_rejects_an_empty_quote_hint():
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    empty = SourceLabelDeclaration(
        label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="   "
    )
    with pytest.raises(LockError, match="quoteHint"):
        _create(anchors, [empty])


def test_create_lock_rejects_a_quote_hint_that_normalizes_to_empty():
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    punctuation_only = SourceLabelDeclaration(
        label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="……"
    )
    with pytest.raises(LockError, match="quoteHint"):
        _create(anchors, [punctuation_only])


def test_duplicate_source_labels_are_rejected_not_silently_overwritten():
    """字典推导会让后一条静默覆盖前一条。source label 是稳定身份，覆盖等于丢失。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。", "丁戊己。")
    clashing = [_declaration(anchors, label="same"), _declaration(anchors, start=1, label="same")]
    with pytest.raises(LockError, match="重复声明"):
        _create(anchors, clashing)
    with pytest.raises(LockError, match="重复声明"):
        migrate_lock(
            {}, clashing, anchors, source_sha256=OLD_SHA,
            parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
        )


def test_duplicate_anchor_ids_within_one_span_are_rejected():
    """anchorOutcomes 逐 anchor 对应 confirmed.anchors，重复项会让对应关系无法成立。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    repeated = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=(anchors[0].anchor_id, anchors[0].anchor_id),
        quote_hint=anchors[0].text,
    )
    with pytest.raises(LockError, match="重复引用"):
        _create(anchors, [repeated])


def test_create_lock_rejects_non_contiguous_or_reversed_spans():
    """SourceSpan 是连续原文范围，不是任意段落集合。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("第一段。", "第二段。", "第三段。")
    for anchor_ids in (
        (anchors[0].anchor_id, anchors[2].anchor_id),
        (anchors[1].anchor_id, anchors[0].anchor_id),
    ):
        declaration = SourceLabelDeclaration(
            label="deadlock",
            anchor_ids=anchor_ids,
            quote_hint="第一段。" if anchor_ids[0] == anchors[0].anchor_id else "第二段。",
        )
        with pytest.raises(LockError, match="同章、顺序正确且连续"):
            _create(anchors, [declaration])


def test_create_lock_rejects_a_cross_chapter_span():
    from books_to_kg.resolver.lock import LockError

    anchors = build_anchors(
        (
            _paragraph("text/a.xhtml", "ch01", "第一章。"),
            _paragraph("text/b.xhtml", "ch02", "第二章。"),
        )
    )
    declaration = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=tuple(anchor.anchor_id for anchor in anchors),
        quote_hint="第一章。",
    )
    with pytest.raises(LockError, match="同章、顺序正确且连续"):
        _create(anchors, [declaration])


def test_migration_isolates_a_span_that_is_no_longer_contiguous():
    """各段 hash 都能精确命中，也不能把插入内容跨过去后自动提升。"""
    before = _build("第一段。", "第二段。")
    lock = _create(before, [_declaration(before, end=2)])
    after = _build("第一段。", "新插入段。", "第二段。")
    migrated = migrate_lock(
        lock,
        [_declaration(before, end=2)],
        after,
        source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "ambiguous"
    assert all(
        outcome["candidateBasis"] == "span_structure_mismatch"
        for outcome in entry["migration"]["anchorOutcomes"]
    )
    assert entry["confirmed"] == lock["deadlock"]["confirmed"]


def test_migrate_lock_adds_newly_declared_labels():
    """只遍历旧 lock 会让本次新增的 source label 直接消失。"""
    anchors = _build("甲乙丙。", "丁戊己。")
    lock = _create(anchors, [_declaration(anchors, label="first")])
    migrated = migrate_lock(
        lock,
        [_declaration(anchors, label="first"), _declaration(anchors, start=1, label="second")],
        anchors,
        source_sha256=OLD_SHA, parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert set(migrated) == {"first", "second"}
    assert migrated["second"]["migration"]["status"] == "unchanged"


def test_multi_anchor_span_records_per_anchor_outcomes():
    """两段 unchanged、一段 changed —— 平铺候选会自相矛盾，逐 anchor 记录才自洽。"""
    before = _build("第一段内容。", "第二段内容。", "中间段。", "第四段内容。")
    lock = _create(before, [_declaration(before, start=1, end=3)])
    after = _build("第一段内容。", "第二段内容。", "改写过的中间段。", "第四段内容。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1, end=3)], after,
        source_sha256=NEW_SHA, parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    outcomes = migrated["deadlock"]["migration"]["anchorOutcomes"]
    assert [o["status"] for o in outcomes] == ["unchanged", "changed"]
    assert migrated["deadlock"]["migration"]["status"] == "changed"
    for outcome in outcomes:
        assert len(outcome["candidateAnchorIds"]) == 1


def test_truncation_never_affects_the_migration_decision():
    """11 段有效来源不该因为诊断上限被误降为 ambiguous。"""
    from dataclasses import replace

    anchors = _build(*[f"第{index}段内容。" for index in range(12)])
    declaration = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=tuple(a.anchor_id for a in anchors[:11]),
        quote_hint=anchors[0].text,
    )
    config = replace(DEFAULT_RESOLVER_CONFIG, max_reported_candidates=2)
    lock = create_lock(
        [declaration], anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP, config=config
    )
    migrated = migrate_lock(
        lock, [declaration], anchors, source_sha256=OLD_SHA,
        parser_fingerprint=OLD_FP, config=config,
    )
    assert migrated["deadlock"]["migration"]["status"] == "unchanged"
    assert len(migrated["deadlock"]["confirmed"]["anchors"]) == 11


def test_write_lock_is_atomic_and_leaves_no_temp_files(tmp_path):
    anchors = _build("甲乙丙。")
    lock = _create(anchors, [_declaration(anchors)])
    path = tmp_path / "anchors.lock.json"
    write_lock(path, lock)
    write_lock(path, lock)
    assert [p.name for p in tmp_path.iterdir()] == ["anchors.lock.json"]


def test_round_trip_is_byte_stable(tmp_path):
    anchors = _build("甲。", "乙。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    path = tmp_path / "anchors.lock.json"
    write_lock(path, lock)
    first = path.read_bytes()
    write_lock(path, read_lock(path))
    assert path.read_bytes() == first
    assert first.endswith(b"\n")
    assert b"generatedAt" not in first


def test_unchanged_content_keeps_confirmed_and_reports_unchanged():
    anchors = _build("甲。", "乙。")
    lock = _create(anchors, [_declaration(anchors)])
    migrated = migrate_lock(
        lock, [_declaration(anchors)], anchors, source_sha256=OLD_SHA,
        parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] == "unchanged"


def test_moved_content_promotes_the_new_address():
    before = _build("会搬家的一段话。", href="text/a.xhtml")
    lock = _create(before, [_declaration(before)])
    after = _build("会搬家的一段话。", href="text/b.xhtml")
    migrated = migrate_lock(
        lock, [_declaration(before)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "moved"
    assert [a["anchorId"] for a in entry["confirmed"]["anchors"]] == [after[0].anchor_id]
    assert entry["confirmed"]["sourceSha256"] == NEW_SHA


def test_isolated_migration_preserves_the_previous_confirmed_anchoring():
    """最关键的一条：隔离时旧依据必须原样保留，否则下次运行无从重试。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    original_confirmed = lock["deadlock"]["confirmed"]

    # 只改中间那段。Option C 靠幸存邻居定位，两侧邻居也跟着改就没有窗口可言，
    # 结论会是 missing 而不是 changed。
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "changed"
    outcome = entry["migration"]["anchorOutcomes"][0]
    assert outcome["anchorId"] == before[1].anchor_id
    assert outcome["candidateAnchorIds"] == [after[1].anchor_id]
    assert outcome["candidateBasis"] == "between_surviving_neighbours"
    # confirmed 一字未动
    assert entry["confirmed"] == original_confirmed


def test_losing_both_neighbours_is_missing_not_changed():
    """两侧邻居一起改掉就没有窗口了。说不清就该说说不清，不能硬凑一个候选。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前。", "改写后的内容。", "后。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] == "missing"
    assert migrated["deadlock"]["migration"]["anchorOutcomes"][0]["candidateAnchorIds"] == []


def test_an_isolated_entry_can_be_retried_on_the_next_run():
    """因为 confirmed 保留了旧指纹，下一次运行仍能重新推断。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    declarations = [_declaration(before, start=1)]

    first = migrate_lock(
        lock, declarations, after, source_sha256=NEW_SHA, parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    second = migrate_lock(
        first, declarations, after, source_sha256=NEW_SHA, parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    assert second["deadlock"]["migration"] == first["deadlock"]["migration"]


def test_agent_can_explicitly_confirm_an_isolated_entry_after_rereading():
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")

    isolated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert isolated["deadlock"]["migration"]["status"] == "changed"

    confirmed = migrate_lock(
        isolated,
        [_declaration(after, start=1)],
        after,
        source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
        agent_confirmed_labels=frozenset({"deadlock"}),
    )
    entry = confirmed["deadlock"]
    assert entry["migration"]["status"] == "unchanged"
    assert [item["anchorId"] for item in entry["confirmed"]["anchors"]] == [
        after[1].anchor_id
    ]
    assert entry["confirmed"]["sourceSha256"] == NEW_SHA


def test_explicit_confirmation_rejects_a_non_isolated_entry():
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    lock = _create(anchors, [_declaration(anchors)])
    with pytest.raises(LockError, match="只有 changed / ambiguous / missing"):
        migrate_lock(
            lock,
            [_declaration(anchors)],
            anchors,
            source_sha256=OLD_SHA,
            parser_fingerprint=OLD_FP,
            config=DEFAULT_RESOLVER_CONFIG,
            agent_confirmed_labels=frozenset({"deadlock"}),
        )


def test_quote_hint_cross_check_downgrades_to_ambiguous():
    """规格 §8.2：hash 说可迁移但 quoteHint 不在 span 中，必须降级。"""
    anchors = _build("甲乙丙丁。")
    lock = _create(anchors, [_declaration(anchors)])
    lying = [
        SourceLabelDeclaration(
            label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="这句话根本不在原文里"
        )
    ]
    migrated = migrate_lock(
        lock, lying, anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "ambiguous"
    # 每条 outcome 也必须同步降级，否则违反"span status == 最严重 outcome"
    assert all(o["status"] == "ambiguous" for o in entry["migration"]["anchorOutcomes"])
    assert all(o["candidateBasis"] == "quote_hint_mismatch" for o in entry["migration"]["anchorOutcomes"])
    assert entry["confirmed"] == lock["deadlock"]["confirmed"]


def test_multi_anchor_span_takes_the_worst_status():
    anchors = _build("保留的一段内容。", "将被替换的一段内容。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    after = _build("保留的一段内容。", "毫不相干的全新内容文字。")
    migrated = migrate_lock(
        lock, [_declaration(anchors, end=2)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] in {"changed", "ambiguous", "missing"}
    assert migrated["deadlock"]["confirmed"] == lock["deadlock"]["confirmed"]


def test_all_five_statuses_exist():
    from books_to_kg.resolver.match import MigrationStatus

    assert {status.value for status in MigrationStatus} == {
        "unchanged", "moved", "changed", "ambiguous", "missing",
    }


def test_resolve_source_returns_the_actual_paragraphs():
    from books_to_kg.resolver.resolve import resolve_source

    anchors = _build("第一段正文。", "第二段正文。", "第三段正文。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    resolved = resolve_source("deadlock", lock, anchors, {"ch01": "第一章"})

    assert resolved.anchor_ids == (anchors[0].anchor_id, anchors[1].anchor_id)
    assert resolved.paragraphs == ("第一段正文。", "第二段正文。")
    assert resolved.chapter_title == "第一章"
    assert "第三段正文。" not in resolved.text


def test_resolve_source_refuses_isolated_labels():
    from books_to_kg.resolver.resolve import SourceUnresolvedError, resolve_source

    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    with pytest.raises(SourceUnresolvedError, match="changed"):
        resolve_source("deadlock", migrated, after, {"ch01": "第一章"})

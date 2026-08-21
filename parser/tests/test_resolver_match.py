from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.match import CandidateBasis, ConfirmedAnchor, MigrationStatus, migrate_anchor
from books_to_kg.source_blocks import SourcePosition


def _current(*pairs):
    return build_anchors(
        tuple(
            ParagraphInput(
                document_ref=href,
                chapter_key="ch01",
                text=text,
                source_position=SourcePosition(kind="epub", payload={"href": href, "fragment": None}),
            )
            for href, text in pairs
        )
    )


def _confirmed(anchor):
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def test_identical_content_is_unchanged():
    anchors = _current(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"))
    outcome = migrate_anchor(_confirmed(anchors[0]), anchors, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.UNCHANGED
    assert outcome.candidate_anchor_ids == (anchors[0].anchor_id,)
    assert outcome.basis is CandidateBasis.EXACT_HASH


def test_same_text_moved_to_a_new_document_is_moved():
    before = _current(("text/a.xhtml", "会搬家的一段话。"))
    after = _current(("text/b.xhtml", "会搬家的一段话。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[0].anchor_id,)


def test_context_change_alone_does_not_affect_a_unique_hash_hit():
    """规格 §8.2 迁移顺序 1：上下文变化不影响唯一命中的结果。"""
    before = _current(("text/a.xhtml", "目标段。"), ("text/a.xhtml", "旧邻居。"))
    after = _current(("text/a.xhtml", "目标段。"), ("text/a.xhtml", "全新的邻居段落。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.UNCHANGED


def test_outcome_carries_the_new_fingerprints_for_promotion():
    anchors = _current(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"))
    outcome = migrate_anchor(_confirmed(anchors[0]), anchors, DEFAULT_RESOLVER_CONFIG)
    promoted = outcome.promoted_anchors
    assert promoted is not None
    assert promoted[0].text_hash == anchors[0].text_hash
    assert promoted[0].next_hash == anchors[1].text_hash


def test_isolated_statuses_do_not_promote():
    before = _current(("text/a.xhtml", "原文。"))
    after = _current(("text/a.xhtml", "毫不相干的另一段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING
    assert outcome.promoted_anchors is None


def test_duplicate_text_is_disambiguated_by_neighbours():
    before = _current(
        ("text/a.xhtml", "前文甲。"), ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "后文甲。")
    )
    after = _current(
        ("text/a.xhtml", "重复段。"),
        ("text/a.xhtml", "前文甲。"),
        ("text/a.xhtml", "重复段。"),
        ("text/a.xhtml", "后文甲。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[2].anchor_id,)
    assert outcome.basis is CandidateBasis.CONTEXT_DISAMBIGUATION


def test_one_sided_context_still_disambiguates():
    before = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "唯一后文。"))
    after = _current(
        ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "唯一后文。")
    )
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_indistinguishable_duplicates_are_ambiguous_not_guessed():
    before = _current(("text/a.xhtml", "重复段。"))
    after = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert len(outcome.candidate_anchor_ids) == 2
    assert outcome.promoted_anchors is None


def test_equal_context_scores_never_break_ties_by_anchor_id():
    """两个候选上下文得分相同时必须 ambiguous，不能按 anchorId 或顺序挑一个。"""
    before = _current(("text/a.xhtml", "邻居。"), ("text/a.xhtml", "重复段。"))
    after = _current(
        ("text/a.xhtml", "邻居。"),
        ("text/a.xhtml", "重复段。"),
        ("text/b.xhtml", "邻居。"),
        ("text/b.xhtml", "重复段。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert set(outcome.candidate_anchor_ids) == {after[1].anchor_id, after[3].anchor_id}


def test_candidates_are_reported_in_paragraph_order():
    before = _current(("text/a.xhtml", "重复段。"))
    after = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.candidate_anchor_ids == (after[0].anchor_id, after[1].anchor_id)


def test_edited_paragraph_between_surviving_neighbours_is_changed():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始内容。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "改写后的内容。"), ("text/a.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.CHANGED
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)
    assert outcome.basis is CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS
    assert outcome.promoted_anchors is None


def test_deleted_paragraph_between_adjacent_neighbours_is_missing():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "将被删除。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING
    assert outcome.candidate_anchor_ids == ()


def test_multiple_paragraphs_in_the_gap_are_ambiguous():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"), ("text/a.xhtml", "新甲。"), ("text/a.xhtml", "新乙。"), ("text/a.xhtml", "后。")
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id, after[2].anchor_id)


def test_repeated_neighbours_producing_multiple_windows_are_ambiguous():
    """幸存邻居重复出现时会有多个可能窗口，必须 ambiguous，不能按顺序挑第一个。"""
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"),
        ("text/a.xhtml", "候选甲。"),
        ("text/a.xhtml", "后。"),
        ("text/a.xhtml", "前。"),
        ("text/a.xhtml", "候选乙。"),
        ("text/a.xhtml", "后。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert set(outcome.candidate_anchor_ids) == {after[1].anchor_id, after[4].anchor_id}


def test_one_sided_survival_yields_ambiguous_with_a_candidate():
    """只有一侧邻居幸存时无法区分"被改写"与"被删除后新插入"，给候选但不判 changed。"""
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "新内容。"), ("text/a.xhtml", "换了的后文。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_no_surviving_neighbour_is_missing():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "全新甲。"), ("text/a.xhtml", "全新乙。"), ("text/a.xhtml", "全新丙。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING


def test_windows_spanning_two_spine_documents_are_never_promoted_to_changed():
    """邻居分处不同 spine document 的"窗口"不是真窗口。

    两侧 hash 都还在，但跨文档配对不成窗口；退回单边幸存，只能 ambiguous。
    关键是**不得**因此判成 changed —— 那等于凭一个假窗口给出唯一候选。
    """
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/b.xhtml", "中间。"), ("text/b.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_empty_book_is_missing():
    before = _current(("text/a.xhtml", "任意内容。"))
    outcome = migrate_anchor(_confirmed(before[0]), (), DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING


def test_matching_returns_the_full_candidate_set_without_truncating():
    """截断是诊断输出的事。在匹配层截断会让候选集参与后续校验时缺项。"""
    from dataclasses import replace

    config = replace(DEFAULT_RESOLVER_CONFIG, max_reported_candidates=2)
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"),
        *[("text/a.xhtml", f"新{index}。") for index in range(5)],
        ("text/a.xhtml", "后。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, config)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert len(outcome.candidate_anchor_ids) == 5

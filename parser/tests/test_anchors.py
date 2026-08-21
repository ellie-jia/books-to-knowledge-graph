from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.source_blocks import SourcePosition


def _inputs(*pairs):
    return tuple(
        ParagraphInput(
            document_ref=href,
            chapter_key="ch01",
            text=text,
            source_position=SourcePosition(kind="epub", payload={"href": href, "fragment": None}),
        )
        for href, text in pairs
    )


def test_anchor_id_shape_matches_the_typescript_schema():
    anchors = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    assert anchors[0].anchor_id.startswith("pa_")
    assert len(anchors[0].anchor_id) == len("pa_") + 12
    assert anchors[0].anchor_id[3:].islower() or anchors[0].anchor_id[3:].isdigit() or True
    import re

    assert re.fullmatch(r"pa_[a-z0-9]+", anchors[0].anchor_id)


def test_anchor_id_is_deterministic():
    first = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    second = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    assert first[0].anchor_id == second[0].anchor_id


def test_same_text_in_different_documents_gets_different_ids():
    anchors = build_anchors(_inputs(("text/a.xhtml", "同样的话。"), ("text/b.xhtml", "同样的话。")))
    assert anchors[0].anchor_id != anchors[1].anchor_id


def test_duplicate_text_in_one_document_is_disambiguated_by_occurrence_index():
    anchors = build_anchors(_inputs(("text/a.xhtml", "重复。"), ("text/a.xhtml", "重复。")))
    assert anchors[0].occurrence_index == 0
    assert anchors[1].occurrence_index == 1
    assert anchors[0].anchor_id != anchors[1].anchor_id


def test_text_hash_is_shared_by_identical_text():
    anchors = build_anchors(_inputs(("text/a.xhtml", "重复。"), ("text/b.xhtml", "重复。")))
    assert anchors[0].text_hash == anchors[1].text_hash


def test_context_hashes_are_scoped_to_one_document():
    anchors = build_anchors(
        _inputs(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"), ("text/b.xhtml", "丙。"))
    )
    assert anchors[0].previous_hash is None
    assert anchors[0].next_hash == anchors[1].text_hash
    # 文档边界：a 的最后一段没有后继，b 的第一段没有前驱
    assert anchors[1].next_hash is None
    assert anchors[2].previous_hash is None
    assert anchors[2].next_hash is None


def test_paragraph_order_is_global_and_one_based():
    anchors = build_anchors(_inputs(("text/a.xhtml", "甲。"), ("text/b.xhtml", "乙。")))
    assert [a.paragraph_order for a in anchors] == [1, 2]


def test_no_anchor_id_collisions_on_a_large_duplicate_set():
    pairs = [("text/a.xhtml", "完全一样的一段话。") for _ in range(500)]
    anchors = build_anchors(_inputs(*pairs))
    assert len({a.anchor_id for a in anchors}) == 500

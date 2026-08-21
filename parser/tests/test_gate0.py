"""Gate 0：两本真实样书端到端。

样书不在版本控制内（受版权保护，见 copyright-and-source-boundaries.md §2.1）。
缺书时整个模块跳过，CI 不依赖它们。本地跑：
    uv run --directory parser pytest tests/test_gate0.py -v -s
"""

from pathlib import Path

import pytest

from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub, with_verdict
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.lock import SourceLabelDeclaration, create_lock, migrate_lock
from books_to_kg.source_blocks import SourcePosition

BOOKS_DIR = Path(__file__).resolve().parents[2] / "data" / "books"
SAMPLES = [("advantage", "优势谈判.epub"), ("harvard", "哈佛商学院谈判课.epub")]

pytestmark = pytest.mark.skipif(
    not all((BOOKS_DIR / filename).is_file() for _, filename in SAMPLES),
    reason="样书不在版本控制内；把 EPUB 放进 data/books/ 后本地运行",
)


@pytest.fixture(scope="module", params=SAMPLES, ids=[key for key, _ in SAMPLES])
def parsed(request):
    book_key, filename = request.param
    result = parse_epub(BOOKS_DIR / filename, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    return with_verdict(result, verdict.status, verdict.reason), verdict


def test_sample_book_reaches_ready(parsed):
    result, verdict = parsed
    assert verdict.status == "ready", f"{result.book_key} 未达 ready：{verdict.failures}"


def _pick_migratable_anchor(anchors) -> int:
    """挑一个满足迁移前提的段落，而不是写死下标。

    要求：本段 textHash 在全书唯一，两侧邻居存在、同 spine document、且各自 hash 也唯一。
    固定用 anchors[10] 的话，样书排版稍变命中重复文本就会让整组迁移断言无故失败。
    """
    counts: dict[str, int] = {}
    for anchor in anchors:
        counts[anchor.text_hash] = counts.get(anchor.text_hash, 0) + 1

    for index in range(1, len(anchors) - 1):
        current, before, after = anchors[index], anchors[index - 1], anchors[index + 1]
        if before.document_ref != current.document_ref or after.document_ref != current.document_ref:
            continue
        if all(counts[a.text_hash] == 1 for a in (current, before, after)):
            return index
    raise AssertionError("样书中找不到 textHash 与两侧邻居均唯一的段落")


def _source_of(book_key: str) -> Path:
    return BOOKS_DIR / next(name for key, name in SAMPLES if key == book_key)


def test_core_files_are_byte_identical_across_runs(parsed, tmp_path):
    result, _ = parsed
    first, second = tmp_path / "a", tmp_path / "b"
    write_book_package(first, result)

    rerun = parse_epub(_source_of(result.book_key), book_key=result.book_key, config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(rerun, DEFAULT_PARSER_CONFIG)
    write_book_package(second, with_verdict(rerun, verdict.status, verdict.reason))

    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert (first / name).read_bytes() == (second / name).read_bytes(), name


def test_no_anchor_id_collisions(parsed):
    result, _ = parsed
    ids = [anchor.anchor_id for anchor in result.anchors]
    assert len(ids) == len(set(ids))


def test_every_chapter_has_paragraphs(parsed):
    result, _ = parsed
    with_paragraphs = {anchor.chapter_key for anchor in result.anchors}
    assert {chapter.chapter_key for chapter in result.chapters} <= with_paragraphs


def test_every_linear_document_is_accounted_for(parsed):
    """规格 §8.2：所有 linear spine document 必须被解析、排除或归入未编目。"""
    result, _ = parsed
    covered = {href for chapter in result.chapters for href in chapter.hrefs}
    excluded = set(result.excluded_hrefs)
    expected = set(result.linear_spine_hrefs)
    assert covered.isdisjoint(excluded)
    assert covered | excluded == expected
    assert len(expected) == result.linear_spine_count


def test_spot_checked_source_labels_resolve_back_to_the_real_text(parsed):
    """Gate 0 判据 3：走完整链路 source label → anchorIds → 段落 → 原文。

    只断言 anchor 自带非空文本是自证；必须经由 lock 和独立的 resolver 取回原文，
    并用一段真实存在的引文验证内容确实对得上。
    """
    from books_to_kg.resolver.resolve import resolve_source

    result, _ = parsed
    chapter_titles = {chapter.chapter_key: chapter.title for chapter in result.chapters}
    step = max(1, len(result.anchors) // 10)
    sampled = result.anchors[::step][:10]

    declarations = [
        SourceLabelDeclaration(
            label=f"sample-{index}",
            anchor_ids=(anchor.anchor_id,),
            # 取真实原文的前 20 字作为引文——首次确认会做交叉校验，写错就建不出 lock
            quote_hint=anchor.text[:20],
        )
        for index, anchor in enumerate(sampled)
    ]
    lock = create_lock(
        declarations, result.anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )

    for declaration, anchor in zip(declarations, sampled, strict=True):
        resolved = resolve_source(declaration.label, lock, result.anchors, chapter_titles)
        assert resolved.anchor_ids == (anchor.anchor_id,)
        assert resolved.text == anchor.text
        assert resolved.chapter_key == anchor.chapter_key
        assert resolved.chapter_title == chapter_titles[anchor.chapter_key]
        assert declaration.quote_hint in resolved.text


def test_gate0_pins_real_chapter_titles(parsed):
    """章节归一化一旦回退到"按深度判定"，这些标题会消失——固定几个真实标题防回归。"""
    result, _ = parsed
    titles = {chapter.title for chapter in result.chapters}
    expected = {
        "advantage": {"第1节 狮子大开口", "第10节 遇到僵局时怎么办"},
        "harvard": {"第一章 架构之力"},
    }[result.book_key]
    missing = expected - titles
    assert not missing, f"缺少真实章节：{missing}；当前共 {len(titles)} 章"


#: 改写后的书用一个占位 sourceSha256——必须是合法的 64 位 hex，
#: 否则 lock 过不了 §8.2 的 hash 合同（TS 侧 sha256Schema 会直接拒绝）。
MUTATED_SHA = f"sha256:{'f0' * 32}"


def test_all_five_migration_statuses_on_real_content(parsed):
    """Gate 0 判据 2：测试 source label 可解析、可迁移，五种状态全覆盖。"""
    result, _ = parsed
    anchors = result.anchors
    assert len(anchors) > 20

    target_index = _pick_migratable_anchor(anchors)
    target = anchors[target_index].anchor_id

    declarations = [
        SourceLabelDeclaration(
            label="span-b",
            anchor_ids=(target,),
            quote_hint=anchors[target_index].text[:30],
        ),
    ]
    lock = create_lock(
        declarations,
        anchors,
        source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    assert all(entry["migration"]["status"] == "unchanged" for entry in lock.values())
    baseline_confirmed = lock["span-b"]["confirmed"]

    def _rebuild(mutate):
        """按 mutate 改写段落文本后重建锚点；返回 None 表示删除该段。"""
        rebuilt = []
        for anchor in anchors:
            text = mutate(anchor)
            if text is None:
                continue
            rebuilt.append(
                ParagraphInput(
                    document_ref=anchor.document_ref,
                    chapter_key=anchor.chapter_key,
                    text=text,
                    source_position=anchor.source_position,
                )
            )
        return build_anchors(tuple(rebuilt))

    # unchanged：原样迁移
    same = migrate_lock(
        lock, declarations, anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert same["span-b"]["migration"]["status"] == "unchanged"

    # moved：同样的文字换一个 spine document
    moved_anchors = build_anchors(
        tuple(
            ParagraphInput(
                document_ref="text/relocated.xhtml",
                chapter_key=a.chapter_key,
                text=a.text,
                source_position=SourcePosition(
                    kind="epub", payload={"href": "text/relocated.xhtml", "fragment": None}
                ),
            )
            for a in anchors
        )
    )
    moved = migrate_lock(
        lock, declarations, moved_anchors, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert moved["span-b"]["migration"]["status"] == "moved"
    # 精确命中可自动提升，confirmed 应指向新地址
    assert moved["span-b"]["confirmed"]["anchors"][0]["anchorId"] != baseline_confirmed["anchors"][0]["anchorId"]

    # changed：目标段落被改写，两侧邻居幸存且间隙恰好一段
    edited = _rebuild(lambda a: (a.text + "（补充说明）") if a.anchor_id == target else a.text)
    changed = migrate_lock(
        lock, declarations, edited, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert changed["span-b"]["migration"]["status"] == "changed"
    assert changed["span-b"]["migration"]["anchorOutcomes"][0]["candidateBasis"] == (
        "between_surviving_neighbours"
    )
    # 隔离状态：confirmed 必须一字未动
    assert changed["span-b"]["confirmed"] == baseline_confirmed

    # missing：目标段落被整段删除，两侧邻居因此直接相邻，间隙为零
    deleted = _rebuild(lambda a: None if a.anchor_id == target else a.text)
    missing = migrate_lock(
        lock, declarations, deleted, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert missing["span-b"]["migration"]["status"] == "missing"
    assert missing["span-b"]["migration"]["anchorOutcomes"][0]["candidateAnchorIds"] == []
    assert missing["span-b"]["confirmed"] == baseline_confirmed

    # ambiguous：quoteHint 交叉校验失败
    lying = [
        SourceLabelDeclaration(
            label="span-b", anchor_ids=(target,), quote_hint="这句话不在原文中出现过"
        )
    ]
    ambiguous = migrate_lock(
        lock, lying, anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert ambiguous["span-b"]["migration"]["status"] == "ambiguous"
    assert ambiguous["span-b"]["confirmed"] == baseline_confirmed


def test_report_the_real_numbers(parsed, capsys):
    """把实际数字打出来，方便和规格 §8.1 生成确认里的估算对账。"""
    result, verdict = parsed
    with capsys.disabled():
        print(
            f"\n{result.book_key}: {len(result.chapters)} 章 · {len(result.anchors)} 段"
            f" · {sum(len(a.text) for a in result.anchors)} 字 · {verdict.status}"
        )

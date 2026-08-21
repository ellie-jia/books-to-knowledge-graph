"""单个已确认锚点的迁移。

迁移顺序（规格 §8.2）：
  1. textHash 唯一命中 → unchanged / moved（上下文变化不影响结果）
  2. textHash 多个候选 → 用同一 spine document 内的相邻 hash 消歧
  3. textHash 无命中 → 幸存邻居之间的间隙推断
  4. 无法消歧 → ambiguous
  5. 没有候选 → missing

序号、block 位置与 anchorId 字典序永远不作为兜底：说不清就是说不清。
V1 不做语义相似度判断。
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

from books_to_kg.anchors import Anchor
from books_to_kg.resolver.config import ResolverConfig


class MigrationStatus(Enum):
    UNCHANGED = "unchanged"
    MOVED = "moved"
    CHANGED = "changed"
    AMBIGUOUS = "ambiguous"
    MISSING = "missing"


class CandidateBasis(Enum):
    EXACT_HASH = "exact_hash"
    CONTEXT_DISAMBIGUATION = "context_disambiguation"
    BETWEEN_SURVIVING_NEIGHBOURS = "between_surviving_neighbours"
    #: hash 判定可迁移，但 quoteHint 不在解析出的 span 中——降级并保留候选供 Agent 核对
    QUOTE_HINT_MISMATCH = "quote_hint_mismatch"
    #: 候选锚点存在，但不再构成同章、顺序正确且连续的来源范围
    SPAN_STRUCTURE_MISMATCH = "span_structure_mismatch"
    NONE = "none"


#: 需要 Agent 回读、不自动提升为 confirmed 的状态。
ISOLATED_STATUSES = frozenset(
    {MigrationStatus.CHANGED, MigrationStatus.AMBIGUOUS, MigrationStatus.MISSING}
)


@dataclass(frozen=True)
class ConfirmedAnchor:
    """lock 中 `confirmed.anchors` 的一条。"""

    anchor_id: str
    text_hash: str
    previous_hash: str | None
    next_hash: str | None


@dataclass(frozen=True)
class MigrationOutcome:
    status: MigrationStatus
    #: **完整**候选集，不截断。截断只发生在写 lock 的报告字段时（见 lock.py）。
    #: 校验与提升必须用完整集合，否则一个 11 段的有效来源会因诊断上限被误降为 ambiguous。
    candidate_anchor_ids: tuple[str, ...]
    basis: CandidateBasis
    #: 仅当状态可自动提升时非空；隔离状态一律为 None。
    promoted_anchors: tuple[ConfirmedAnchor, ...] | None = None


def _as_confirmed(anchor: Anchor) -> ConfirmedAnchor:
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def _resolved(status: MigrationStatus, anchor: Anchor, basis: CandidateBasis) -> MigrationOutcome:
    return MigrationOutcome(
        status=status,
        candidate_anchor_ids=(anchor.anchor_id,),
        basis=basis,
        promoted_anchors=(_as_confirmed(anchor),),
    )


def _isolated(
    status: MigrationStatus,
    candidates: list[Anchor],
    basis: CandidateBasis,
    config: ResolverConfig,
) -> MigrationOutcome:
    """隔离状态：报告**完整**候选集，不提升。

    这里不截断——截断是诊断输出的事，放在 lock.py 写 payload 时做。
    在这里截断会让候选集参与后续校验时缺项。
    """
    del config  # 截断已移出本函数；保留参数避免调用点大改
    ordered = sorted(candidates, key=lambda anchor: anchor.paragraph_order)
    return MigrationOutcome(
        status=status,
        candidate_anchor_ids=tuple(anchor.anchor_id for anchor in ordered),
        basis=basis,
        promoted_anchors=None,
    )


def _disambiguate(
    confirmed: ConfirmedAnchor, candidates: list[Anchor], config: ResolverConfig
) -> MigrationOutcome:
    """同文候选用相邻段落 hash 消歧。

    只有唯一最高分才接受。并列一律 ambiguous——按 anchorId 或段落顺序挑一个就是猜。
    """

    def score(anchor: Anchor) -> int:
        matched = 0
        if confirmed.previous_hash is not None and anchor.previous_hash == confirmed.previous_hash:
            matched += 1
        if confirmed.next_hash is not None and anchor.next_hash == confirmed.next_hash:
            matched += 1
        return matched

    best = max(score(anchor) for anchor in candidates)
    if best == 0:
        return _isolated(
            MigrationStatus.AMBIGUOUS, candidates, CandidateBasis.CONTEXT_DISAMBIGUATION, config
        )

    tied = [anchor for anchor in candidates if score(anchor) == best]
    if len(tied) > 1:
        return _isolated(
            MigrationStatus.AMBIGUOUS, tied, CandidateBasis.CONTEXT_DISAMBIGUATION, config
        )

    winner = tied[0]
    status = (
        MigrationStatus.UNCHANGED
        if winner.anchor_id == confirmed.anchor_id
        else MigrationStatus.MOVED
    )
    return _resolved(status, winner, CandidateBasis.CONTEXT_DISAMBIGUATION)


def _positions_of(current: tuple[Anchor, ...], text_hash: str | None) -> list[int]:
    if text_hash is None:
        return []
    return [index for index, anchor in enumerate(current) if anchor.text_hash == text_hash]


def _minimal_windows(
    current: tuple[Anchor, ...], before: list[int], after: list[int]
) -> list[tuple[int, int]]:
    """只保留最近邻窗口。

    邻居重复出现时把每个 previous 与每个 next 两两配对，会造出跨越整段重复块的"窗口"，
    连幸存邻居自己都会被算成候选。旧位置的定义是 previous 紧邻其前、next 紧邻其后，
    所以只有最近邻配对才可能是原来的邻域。规则确定性，不需要阈值。
    """

    def same_document(start: int, end: int) -> bool:
        return current[start].document_ref == current[end].document_ref

    windows: set[tuple[int, int]] = set()
    for start in before:
        nearest = next((end for end in after if end > start and same_document(start, end)), None)
        if nearest is not None:
            windows.add((start, nearest))
    for end in after:
        nearest = next(
            (start for start in reversed(before) if start < end and same_document(start, end)),
            None,
        )
        if nearest is not None:
            windows.add((nearest, end))
    return sorted(windows)


def _neighbour_gap(
    confirmed: ConfirmedAnchor, current: tuple[Anchor, ...], config: ResolverConfig
) -> MigrationOutcome:
    """在幸存邻居之间寻找旧位置上的替代候选。

    这不是语义相似度推断——它只回答"旧位置现在是什么"。
    窗口必须落在同一 spine document 内，否则不是真窗口。
    """
    missing = MigrationOutcome(
        status=MigrationStatus.MISSING, candidate_anchor_ids=(), basis=CandidateBasis.NONE
    )
    if not current:
        return missing

    before = _positions_of(current, confirmed.previous_hash)
    after = _positions_of(current, confirmed.next_hash)
    windows = _minimal_windows(current, before, after)

    if windows:
        gaps = [current[start + 1 : end] for start, end in windows]
        if len(windows) == 1:
            gap = gaps[0]
            if not gap:
                return missing
            if len(gap) == 1:
                return MigrationOutcome(
                    status=MigrationStatus.CHANGED,
                    candidate_anchor_ids=(gap[0].anchor_id,),
                    basis=CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
                    promoted_anchors=None,
                )
            return _isolated(
                MigrationStatus.AMBIGUOUS,
                list(gap),
                CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
                config,
            )

        # 多个窗口：邻居重复出现，说不清是哪一个。不按顺序挑第一个。
        merged = [anchor for gap in gaps for anchor in gap]
        if not merged:
            return missing
        unique = {anchor.anchor_id: anchor for anchor in merged}
        return _isolated(
            MigrationStatus.AMBIGUOUS,
            list(unique.values()),
            CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
            config,
        )

    # 单边幸存：能给候选，但无法区分"被改写"与"被删除后新插入" → ambiguous
    single_sided: list[Anchor] = []
    for start in before:
        following = start + 1
        if following < len(current) and current[following].document_ref == current[start].document_ref:
            single_sided.append(current[following])
    for end in after:
        preceding = end - 1
        if preceding >= 0 and current[preceding].document_ref == current[end].document_ref:
            single_sided.append(current[preceding])

    if not single_sided:
        return missing

    unique = {anchor.anchor_id: anchor for anchor in single_sided}
    return _isolated(
        MigrationStatus.AMBIGUOUS,
        list(unique.values()),
        CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
        config,
    )


def migrate_anchor(
    confirmed: ConfirmedAnchor, current: tuple[Anchor, ...], config: ResolverConfig
) -> MigrationOutcome:
    exact = [anchor for anchor in current if anchor.text_hash == confirmed.text_hash]

    if len(exact) == 1:
        anchor = exact[0]
        status = (
            MigrationStatus.UNCHANGED
            if anchor.anchor_id == confirmed.anchor_id
            else MigrationStatus.MOVED
        )
        return _resolved(status, anchor, CandidateBasis.EXACT_HASH)

    if len(exact) > 1:
        return _disambiguate(confirmed, exact, config)

    return _neighbour_gap(confirmed, current, config)

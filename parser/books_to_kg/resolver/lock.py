"""anchors.lock.json 读写与迁移。

lock 是 source label 跨 Parser 版本的**唯一**连续性载体：`compiled/` 可删除重建，
旧 Book Package 在 parser 升级后无法重建，因此 lock 必须自足携带旧内容指纹。

`confirmed` 只在能够自动提升时更新；隔离状态下原样保留，否则下次运行无从重试。
"""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor
from books_to_kg.canonical import dumps_file
from books_to_kg.resolver.config import ResolverConfig, normalize_for_matching, resolver_fingerprint
from books_to_kg.resolver.match import (
    ISOLATED_STATUSES,
    CandidateBasis,
    ConfirmedAnchor,
    MigrationOutcome,
    MigrationStatus,
    migrate_anchor,
)

_SEVERITY = {
    MigrationStatus.UNCHANGED: 0,
    MigrationStatus.MOVED: 1,
    MigrationStatus.CHANGED: 2,
    MigrationStatus.AMBIGUOUS: 3,
    MigrationStatus.MISSING: 4,
}


class LockError(RuntimeError):
    """lock 无法建立或迁移。"""


@dataclass(frozen=True)
class SourceLabelDeclaration:
    """book-map.yaml 中的一条来源声明。P0-B 由测试构造，P0-C 由 Agent 写。"""

    label: str
    anchor_ids: tuple[str, ...]
    quote_hint: str


def _as_confirmed(anchor: Anchor) -> ConfirmedAnchor:
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def _span_text(anchors: list[Anchor]) -> str:
    """段落之间必须有分隔符，否则前一段结尾与后一段开头会粘成不存在的字符串。"""
    return normalize_for_matching("\n\n".join(anchor.text for anchor in anchors))


def _quote_hint_matches(declaration: SourceLabelDeclaration, anchors: list[Anchor]) -> bool:
    normalized_hint = normalize_for_matching(declaration.quote_hint)
    if not normalized_hint:
        return False
    return normalized_hint in _span_text(anchors)


def _span_is_contiguous(resolved: list[Anchor], all_anchors: tuple[Anchor, ...]) -> bool:
    """来源必须是同一逻辑章节中按书序排列的连续段落。

    逻辑章节可以跨 Calibre split 形成的多个 spine document，因此这里按 Book Package
    的全局 anchor 顺序判断，而不是强制 href 相同。
    """
    if not resolved or len({anchor.chapter_key for anchor in resolved}) != 1:
        return False
    position_by_id = {anchor.anchor_id: index for index, anchor in enumerate(all_anchors)}
    positions = [position_by_id[anchor.anchor_id] for anchor in resolved]
    return positions == list(range(positions[0], positions[0] + len(positions)))


def _confirmed_payload(anchors: list[ConfirmedAnchor], sha: str, parser_fp: str) -> dict:
    return {
        "anchors": [
            {
                "anchorId": anchor.anchor_id,
                "textHash": anchor.text_hash,
                "previousHash": anchor.previous_hash,
                "nextHash": anchor.next_hash,
            }
            for anchor in anchors
        ],
        "sourceSha256": sha,
        "parserFingerprint": parser_fp,
    }


def _outcome_payload(anchor_id: str, outcome: MigrationOutcome, config: ResolverConfig) -> dict:
    """逐 anchor 的迁移记录。截断**只在这里**发生，且只影响可读性。"""
    limit = config.max_reported_candidates
    full = list(outcome.candidate_anchor_ids)
    return {
        "anchorId": anchor_id,
        "status": outcome.status.value,
        "candidateAnchorIds": full[:limit],
        "candidateBasis": outcome.basis.value,
        "candidatesTruncated": len(full) > limit,
    }


def _migration_payload(
    status: MigrationStatus,
    outcomes: list[dict],
    *,
    sha: str,
    parser_fp: str,
    config: ResolverConfig,
) -> dict:
    return {
        "status": status.value,
        "anchorOutcomes": outcomes,
        "sourceSha256": sha,
        "parserFingerprint": parser_fp,
        "anchorResolverFingerprint": resolver_fingerprint(config),
    }


def _fresh_entry(
    declaration: SourceLabelDeclaration,
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
) -> dict:
    """为一条尚未进入 lock 的声明建立首个 confirmed。"""
    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    resolved = [by_id[a] for a in declaration.anchor_ids if a in by_id]
    if len(resolved) != len(declaration.anchor_ids):
        raise LockError(
            f"source label {declaration.label} 引用了当前 Book Package 中不存在的 anchorId"
        )
    if len(set(declaration.anchor_ids)) != len(declaration.anchor_ids):
        raise LockError(
            f"source label {declaration.label} 重复引用了同一个 anchorId；"
            f"anchorOutcomes 逐 anchor 对应，重复项会让对应关系无法成立"
        )
    if not _span_is_contiguous(resolved, anchors):
        raise LockError(
            f"source label {declaration.label} 的 anchorIds 必须同章、顺序正确且连续"
        )
    # 首次确认同样要过 quoteHint 交叉校验——错误或空的引文不该被固化成 confirmed
    if not _quote_hint_matches(declaration, resolved):
        raise LockError(
            f"source label {declaration.label} 的 quoteHint 不是所引用范围内的连续原文摘录"
        )

    return {
        "confirmed": _confirmed_payload(
            [_as_confirmed(a) for a in resolved], source_sha256, parser_fingerprint
        ),
        "migration": _migration_payload(
            MigrationStatus.UNCHANGED,
            [
                {
                    "anchorId": anchor.anchor_id,
                    "status": MigrationStatus.UNCHANGED.value,
                    "candidateAnchorIds": [anchor.anchor_id],
                    "candidateBasis": CandidateBasis.EXACT_HASH.value,
                    "candidatesTruncated": False,
                }
                for anchor in resolved
            ],
            sha=source_sha256,
            parser_fp=parser_fingerprint,
            config=config,
        ),
    }


def _index_declarations(
    declarations: list[SourceLabelDeclaration],
) -> dict[str, SourceLabelDeclaration]:
    """按 label 建索引，重复 label 显式报错。

    字典推导会让后一条静默覆盖前一条：source label 是稳定身份，
    悄悄丢掉一条声明意味着某个来源在产物里指向了别人的锚点。
    """
    indexed: dict[str, SourceLabelDeclaration] = {}
    for declaration in declarations:
        if declaration.label in indexed:
            raise LockError(f"source label 重复声明：{declaration.label}")
        indexed[declaration.label] = declaration
    return indexed


def create_lock(
    declarations: list[SourceLabelDeclaration],
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
) -> dict:
    return {
        label: _fresh_entry(
            declaration,
            anchors,
            source_sha256=source_sha256,
            parser_fingerprint=parser_fingerprint,
            config=config,
        )
        for label, declaration in _index_declarations(declarations).items()
    }


def migrate_lock(
    previous: dict,
    declarations: list[SourceLabelDeclaration],
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
    agent_confirmed_labels: frozenset[str] = frozenset(),
) -> dict:
    """迁移全部来源；显式确认项必须来自上一轮隔离状态并重新通过声明校验。"""
    declared = _index_declarations(declarations)
    unknown_confirmations = agent_confirmed_labels - declared.keys()
    if unknown_confirmations:
        raise LockError(
            "要求确认的 source label 没有对应声明："
            + ", ".join(sorted(unknown_confirmations))
        )
    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    lock: dict[str, dict] = {}

    # 遍历**声明**而不是旧 lock：只遍历旧 lock 会让本次新增的 source label 直接消失
    for label, declaration in declared.items():
        entry = previous.get(label)

        if entry is None:
            if label in agent_confirmed_labels:
                raise LockError(f"source label {label} 尚未进入 lock，不能作为迁移结果确认")
            lock[label] = _fresh_entry(
                declaration,
                anchors,
                source_sha256=source_sha256,
                parser_fingerprint=parser_fingerprint,
                config=config,
            )
            continue

        if label in agent_confirmed_labels:
            previous_status = entry["migration"]["status"]
            if previous_status not in {status.value for status in ISOLATED_STATUSES}:
                raise LockError(
                    f"source label {label} 当前状态为 {previous_status}，"
                    "只有 changed / ambiguous / missing 可以由 Agent 显式确认"
                )
            # Agent 已回读当前来源并更新声明。重新执行结构与 quoteHint 校验，
            # 只有校验通过才以当前地址替换 confirmed。
            lock[label] = _fresh_entry(
                declaration,
                anchors,
                source_sha256=source_sha256,
                parser_fingerprint=parser_fingerprint,
                config=config,
            )
            continue

        confirmed_anchors = [
            ConfirmedAnchor(
                anchor_id=item["anchorId"],
                text_hash=item["textHash"],
                previous_hash=item["previousHash"],
                next_hash=item["nextHash"],
            )
            for item in entry["confirmed"]["anchors"]
        ]

        outcomes = [migrate_anchor(item, anchors, config) for item in confirmed_anchors]
        worst = max(
            (outcome.status for outcome in outcomes),
            key=lambda status: _SEVERITY[status],
            default=MigrationStatus.MISSING,
        )
        promoted = [item for outcome in outcomes for item in (outcome.promoted_anchors or ())]

        # quoteHint 交叉校验用**完整**解析结果，不用被截断的诊断字段。
        # 校验失败时必须把**每条** outcome 一并降级——只改 span 级 status 会让
        # "span status == 最严重 outcome" 这条不变量失效，产出违反自身 schema 的 lock。
        if worst not in ISOLATED_STATUSES:
            resolved = [by_id[a.anchor_id] for a in promoted if a.anchor_id in by_id]
            mismatch_basis = (
                CandidateBasis.SPAN_STRUCTURE_MISMATCH
                if not _span_is_contiguous(resolved, anchors)
                else (
                    CandidateBasis.QUOTE_HINT_MISMATCH
                    if not _quote_hint_matches(declaration, resolved)
                    else None
                )
            )
            if mismatch_basis is not None:
                worst = MigrationStatus.AMBIGUOUS
                outcomes = [
                    MigrationOutcome(
                        status=MigrationStatus.AMBIGUOUS,
                        candidate_anchor_ids=outcome.candidate_anchor_ids,
                        basis=mismatch_basis,
                        promoted_anchors=None,
                    )
                    for outcome in outcomes
                ]
                promoted = []

        payload_outcomes = [
            _outcome_payload(confirmed.anchor_id, outcome, config)
            for confirmed, outcome in zip(confirmed_anchors, outcomes, strict=True)
        ]

        # 隔离：confirmed 原样保留，只记录本次尝试
        new_confirmed = (
            entry["confirmed"]
            if worst in ISOLATED_STATUSES
            else _confirmed_payload(promoted, source_sha256, parser_fingerprint)
        )

        lock[label] = {
            "confirmed": new_confirmed,
            "migration": _migration_payload(
                worst,
                payload_outcomes,
                sha=source_sha256,
                parser_fp=parser_fingerprint,
                config=config,
            ),
        }

    return lock


def read_lock(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_lock(path: Path, lock: dict) -> None:
    """原子写入。

    lock 是唯一不可重建的状态文件——直接覆盖时进程被打断会留下半截 JSON，
    而它一旦损坏，所有 source label 的跨版本连续性就断了。
    同目录临时文件 → flush → fsync → os.replace()。
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
    )
    try:
        with handle:
            handle.write(dumps_file(lock))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(handle.name, path)
    except BaseException:
        Path(handle.name).unlink(missing_ok=True)
        raise

"""段落地址。

anchorId 只由 (spineHref, textHash, occurrenceIndex) 决定——不含 chapterKey、不含段落序号。
章节归一化规则改变时 anchorId 必须保持不变，这是 §8.2 要的性质。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

from books_to_kg.canonical import sha256_of

ANCHOR_ID_HEX_LENGTH = 12


@dataclass(frozen=True)
class ParagraphInput:
    spine_href: str
    chapter_key: str
    text: str


@dataclass(frozen=True)
class Anchor:
    anchor_id: str
    spine_href: str
    fragment: str | None
    text_hash: str
    occurrence_index: int
    previous_hash: str | None
    next_hash: str | None
    chapter_key: str
    paragraph_order: int
    text: str


def compute_anchor_id(spine_href: str, text_hash: str, occurrence_index: int) -> str:
    payload = "\x00".join((spine_href, text_hash, str(occurrence_index)))
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"pa_{digest[:ANCHOR_ID_HEX_LENGTH]}"


def build_anchors(paragraphs: tuple[ParagraphInput, ...]) -> tuple[Anchor, ...]:
    hashes = [sha256_of(item.text) for item in paragraphs]

    # occurrenceIndex 只在同一 spine document 内计数
    seen: dict[tuple[str, str], int] = {}
    occurrences: list[int] = []
    for item, text_hash in zip(paragraphs, hashes, strict=True):
        key = (item.spine_href, text_hash)
        index = seen.get(key, 0)
        occurrences.append(index)
        seen[key] = index + 1

    anchors: list[Anchor] = []
    for position, (item, text_hash, occurrence) in enumerate(
        zip(paragraphs, hashes, occurrences, strict=True)
    ):
        same_doc_before = position > 0 and paragraphs[position - 1].spine_href == item.spine_href
        same_doc_after = (
            position + 1 < len(paragraphs)
            and paragraphs[position + 1].spine_href == item.spine_href
        )
        anchors.append(
            Anchor(
                anchor_id=compute_anchor_id(item.spine_href, text_hash, occurrence),
                spine_href=item.spine_href,
                fragment=None,
                text_hash=text_hash,
                occurrence_index=occurrence,
                previous_hash=hashes[position - 1] if same_doc_before else None,
                next_hash=hashes[position + 1] if same_doc_after else None,
                chapter_key=item.chapter_key,
                paragraph_order=position + 1,
                text=item.text,
            )
        )
    return tuple(anchors)

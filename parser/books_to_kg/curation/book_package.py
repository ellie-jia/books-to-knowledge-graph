"""读取当前 Book Package，供来源提示解析（source_hints.py）与 lock 生成使用。

只读 manifest.json / chapters.json / anchors.json / paragraphs.jsonl；不读
full-text.md——那是便于人工查看的投影，不是身份来源。这里不做 Schema 校验
（那是 TypeScript 侧的职责），只做重建 Anchor 对象所必需的交叉一致性检查。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor
from books_to_kg.source_blocks import SourcePosition


class BookPackageReadError(RuntimeError):
    """Book Package 内部不一致，或不是 curation 可接受的形态。"""


@dataclass(frozen=True)
class CurationChapter:
    chapter_key: str
    title: str
    order: int
    #: 章节内顺序，与 chapters.json 的 anchorIds 数组顺序一致。
    anchors: tuple[Anchor, ...]


@dataclass(frozen=True)
class CurationBookPackage:
    manifest: dict
    #: 按 chapters.json 的 order 声明顺序。
    chapters: tuple[CurationChapter, ...]
    #: 全书 canonical 顺序（按 paragraphOrder 升序），供 contiguity 校验与 lock 生成使用。
    anchors: tuple[Anchor, ...]

    def chapter_anchors(self, chapter_key: str) -> tuple[Anchor, ...]:
        for chapter in self.chapters:
            if chapter.chapter_key == chapter_key:
                return chapter.anchors
        raise BookPackageReadError(f"未知章节：{chapter_key}")


def _read_json(path: Path) -> dict:
    if not path.is_file():
        raise BookPackageReadError(f"缺少文件：{path}")
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise BookPackageReadError(f"{path} 根节点必须是 JSON object")
    return raw


def _read_paragraphs(path: Path) -> dict[str, dict]:
    if not path.is_file():
        raise BookPackageReadError(f"缺少文件：{path}")
    rows: dict[str, dict] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        anchor_id = row.get("anchorId")
        if not isinstance(anchor_id, str) or not anchor_id:
            raise BookPackageReadError("paragraphs.jsonl 中存在缺少 anchorId 的记录")
        if anchor_id in rows:
            raise BookPackageReadError(f"paragraphs.jsonl 中 anchorId 重复：{anchor_id}")
        rows[anchor_id] = row
    return rows


def read_book_package(package_dir: Path) -> CurationBookPackage:
    manifest = _read_json(package_dir / "manifest.json")
    book_key = manifest.get("bookKey")

    if manifest.get("sourceGranularity") != "paragraph" or manifest.get("traceabilityStatus") != "ready":
        raise BookPackageReadError(
            f"{book_key}：curation 只接受 paragraph 粒度且 ready 状态的 Book Package"
            f"（当前 sourceGranularity={manifest.get('sourceGranularity')!r}，"
            f"traceabilityStatus={manifest.get('traceabilityStatus')!r}）"
        )

    chapters_file = _read_json(package_dir / "chapters.json")
    anchors_file = _read_json(package_dir / "anchors.json")
    if chapters_file.get("bookKey") != book_key:
        raise BookPackageReadError(
            f"chapters.json 的 bookKey（{chapters_file.get('bookKey')!r}）"
            f"与 manifest.json（{book_key!r}）不一致"
        )
    if anchors_file.get("bookKey") != book_key:
        raise BookPackageReadError(
            f"anchors.json 的 bookKey（{anchors_file.get('bookKey')!r}）"
            f"与 manifest.json（{book_key!r}）不一致"
        )

    paragraphs_by_id = _read_paragraphs(package_dir / "paragraphs.jsonl")

    seen_anchor_ids: set[str] = set()
    anchors_by_id: dict[str, Anchor] = {}
    for record in anchors_file.get("anchors", []):
        anchor_id = record["anchorId"]
        if anchor_id in seen_anchor_ids:
            raise BookPackageReadError(f"anchors.json 中 anchorId 重复：{anchor_id}")
        seen_anchor_ids.add(anchor_id)

        paragraph = paragraphs_by_id.get(anchor_id)
        if paragraph is None:
            raise BookPackageReadError(f"anchorId {anchor_id} 在 paragraphs.jsonl 中缺失对应正文")
        if paragraph["order"] != record["paragraphOrder"]:
            raise BookPackageReadError(
                f"anchorId {anchor_id} 的段落序号不一致："
                f"anchors.json={record['paragraphOrder']}，paragraphs.jsonl={paragraph['order']}"
            )
        if paragraph["chapterKey"] != record["chapterKey"]:
            raise BookPackageReadError(
                f"anchorId {anchor_id} 的 chapterKey 不一致："
                f"anchors.json={record['chapterKey']}，paragraphs.jsonl={paragraph['chapterKey']}"
            )

        source_position_record = record["sourcePosition"]
        anchors_by_id[anchor_id] = Anchor(
            anchor_id=anchor_id,
            document_ref=record["documentRef"],
            source_position=SourcePosition(
                kind=source_position_record["kind"],
                payload={k: v for k, v in source_position_record.items() if k != "kind"},
            ),
            text_hash=record["textHash"],
            occurrence_index=record["occurrenceIndexAmongSameHash"],
            previous_hash=record.get("previousHash"),
            next_hash=record.get("nextHash"),
            chapter_key=record["chapterKey"],
            paragraph_order=record["paragraphOrder"],
            text=paragraph["text"],
        )

    chapters: list[CurationChapter] = []
    for chapter_record in chapters_file.get("chapters", []):
        chapter_key = chapter_record["chapterKey"]
        resolved: list[Anchor] = []
        for anchor_id in chapter_record.get("anchorIds", []):
            anchor = anchors_by_id.get(anchor_id)
            if anchor is None:
                raise BookPackageReadError(
                    f"章节 {chapter_key} 引用的 anchorId {anchor_id} 不存在于 anchors.json"
                )
            resolved.append(anchor)
        chapters.append(
            CurationChapter(
                chapter_key=chapter_key,
                title=chapter_record["title"],
                order=chapter_record["order"],
                anchors=tuple(resolved),
            )
        )

    ordered_anchors = tuple(sorted(anchors_by_id.values(), key=lambda anchor: anchor.paragraph_order))

    return CurationBookPackage(manifest=manifest, chapters=tuple(chapters), anchors=ordered_anchors)

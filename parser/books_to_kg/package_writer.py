"""Book Package 落盘。

`chapters.json` / `paragraphs.jsonl` / `anchors.json` 是逐字节确定性文件：
不含生成时间、机器路径或耗时。这三项只允许出现在 parse-report.json（Task 12）。
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from books_to_kg.canonical import dumps_file, dumps_jsonl
from books_to_kg.config import BOOK_PACKAGE_SCHEMA_VERSION
from books_to_kg.pipeline import ParseResult
from books_to_kg.source_blocks import SourcePosition


def package_id(source_sha256: str, parser_fingerprint: str) -> str:
    """内容寻址的 packageId：只由 source 与 parser 指纹决定，与 bookKey/Collection 无关，
    同一本书在两个 Collection 里各自命名也必须落到同一个 packageId。必须与 TypeScript
    `parserPackageRequestKey` + `pkg_` 前缀逐字节一致（见 collection-storage/source-library.ts）。
    """
    digest = hashlib.sha256(f"{source_sha256}\0{parser_fingerprint}".encode("utf-8")).hexdigest()
    return f"pkg_{digest}"


def manifest_payload(result: ParseResult) -> dict:
    return {
        "bookKey": result.book_key,
        "title": result.title,
        "author": result.author,
        "language": result.language,
        "sourceFile": result.source_file,
        "sourceSha256": result.source_sha256,
        "sourceFormat": result.source_format,
        "parserProfile": result.parser_profile,
        "parserFingerprint": result.parser_fingerprint,
        "parserDescriptor": result.parser_descriptor,
        "bookPackageSchemaVersion": BOOK_PACKAGE_SCHEMA_VERSION,
        "sourceGranularity": "paragraph",
        "traceabilityStatus": result.traceability_status,
        "contentType": "text",
    }


def chapters_payload(result: ParseResult) -> dict:
    anchors_by_chapter: dict[str, list[str]] = {}
    for anchor in result.anchors:
        anchors_by_chapter.setdefault(anchor.chapter_key, []).append(anchor.anchor_id)
    return {
        "bookKey": result.book_key,
        "chapters": [
            {
                "chapterKey": chapter.chapter_key,
                "title": chapter.title,
                "order": chapter.order,
                "anchorIds": anchors_by_chapter.get(chapter.chapter_key, []),
            }
            for chapter in result.chapters
        ],
    }


def _source_position_payload(position: SourcePosition) -> dict:
    """把 `SourcePosition(kind, payload)` 拍平成 anchors.json 的判别式联合形状。"""
    return {"kind": position.kind, **position.payload}


def anchors_payload(result: ParseResult) -> dict:
    return {
        "bookKey": result.book_key,
        "anchors": [
            {
                "anchorId": anchor.anchor_id,
                "documentRef": anchor.document_ref,
                "sourcePosition": _source_position_payload(anchor.source_position),
                "textHash": anchor.text_hash,
                "occurrenceIndexAmongSameHash": anchor.occurrence_index,
                "previousHash": anchor.previous_hash,
                "nextHash": anchor.next_hash,
                "chapterKey": anchor.chapter_key,
                "paragraphOrder": anchor.paragraph_order,
            }
            for anchor in result.anchors
        ],
    }


def full_text_payload(result: ParseResult) -> str:
    lines: list[str] = []
    for chapter in result.chapters:
        lines.append(f"# {chapter.title}\n")
        for anchor in result.anchors:
            if anchor.chapter_key == chapter.chapter_key:
                lines.append(f"{anchor.text}\n")
        lines.append("")
    return "\n".join(lines)


def paragraphs_payload(result: ParseResult) -> str:
    return dumps_jsonl(
        {
            "anchorId": anchor.anchor_id,
            "chapterKey": anchor.chapter_key,
            "order": anchor.paragraph_order,
            "text": anchor.text,
        }
        for anchor in result.anchors
    )


def write_book_package(out_dir: Path, result: ParseResult) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "manifest.json").write_text(dumps_file(manifest_payload(result)), encoding="utf-8")
    (out_dir / "chapters.json").write_text(dumps_file(chapters_payload(result)), encoding="utf-8")
    (out_dir / "anchors.json").write_text(dumps_file(anchors_payload(result)), encoding="utf-8")
    (out_dir / "paragraphs.jsonl").write_text(paragraphs_payload(result), encoding="utf-8")
    (out_dir / "full-text.md").write_text(full_text_payload(result), encoding="utf-8")

"""parse-report.json 与 source-scan-report.json。

这两份报告是**唯一**允许写入生成时间的产物；核心的三个 Book Package 文件与
输入扫描的文件记录本身必须保持逐字节确定，不受报告生成时间影响。
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from books_to_kg.canonical import dumps_file
from books_to_kg.eligibility import EligibilityVerdict
from books_to_kg.input_scanner import ScanReport
from books_to_kg.pipeline import ParseResult


def build_report(
    result: ParseResult,
    verdict: EligibilityVerdict,
    *,
    source_path: Path,
    duration_seconds: float,
    byte_identical_rerun: bool | None,
) -> dict:
    body_characters = sum(len(a.text) for a in result.anchors)
    short_chapters = [
        c.chapter_key
        for c in result.chapters
        if sum(1 for a in result.anchors if a.chapter_key == c.chapter_key) < 3
    ]
    text_counts: dict[str, int] = {}
    for anchor in result.anchors:
        text_counts[anchor.text_hash] = text_counts.get(anchor.text_hash, 0) + 1

    return {
        "parserName": "books-to-kg",
        "parserFingerprint": result.parser_fingerprint,
        "bookKey": result.book_key,
        "sourceFile": str(source_path),
        "sourceSha256": result.source_sha256,
        "sourceGranularity": "paragraph",
        "traceabilityStatus": verdict.status,
        "unsupportedReason": verdict.reason,
        "encryptionVerdict": result.encryption_verdict,
        "navTargetCount": result.nav_target_count,
        "navTargetResolvableCount": result.resolvable_nav_target_count,
        "navSource": result.nav_source,
        "invisibleCharactersRemoved": result.invisible_characters_removed,
        "linearSpineHrefs": list(result.linear_spine_hrefs),
        "linearSpineCount": result.linear_spine_count,
        "excludedHrefCount": len(result.excluded_hrefs),
        "excludedBodyCharacterCount": result.excluded_body_character_count,
        "intervalKindCounts": result.kind_counts,
        "chapterCount": len(result.chapters),
        "paragraphCount": len(result.anchors),
        "bodyCharacterCount": body_characters,
        "emptyChapterCount": sum(
            1
            for c in result.chapters
            if not any(a.chapter_key == c.chapter_key for a in result.anchors)
        ),
        "shortChapterKeys": short_chapters,
        "duplicateTextCandidateCount": sum(1 for count in text_counts.values() if count > 1),
        "byteIdenticalRerun": byte_identical_rerun,
        "eligibilityFailures": list(verdict.failures),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "durationSeconds": round(duration_seconds, 3),
    }


def write_report(out_dir: Path, report: dict) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "parse-report.json").write_text(dumps_file(report), encoding="utf-8")


def build_scan_report(scan: ScanReport) -> dict:
    """一次 `analyze` 调用的输入扫描汇总：每个已识别文件的稳定记录，含 unsupported_format。"""
    files = [
        {
            "relativePath": entry.relative_path,
            "status": entry.status,
            "extension": entry.extension,
            "sizeBytes": entry.size,
            "sha256": entry.sha256,
        }
        for entry in scan.files
    ]
    return {
        "schemaVersion": 1,
        "sourceInputs": list(scan.source_inputs),
        "files": files,
        "eligibleCandidateCount": sum(1 for f in scan.files if f.status == "eligible_candidate"),
        "unsupportedFormatCount": sum(1 for f in scan.files if f.status == "unsupported_format"),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


def write_scan_report(out_dir: Path, report: dict) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "source-scan-report.json").write_text(dumps_file(report), encoding="utf-8")

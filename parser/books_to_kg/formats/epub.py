"""EPUB format adapter。

不重写 container/nav/interval 实现——`extract_epub()` 是 `pipeline.parse_epub()` 原有编排逻辑
的搬迁，字节不变；这里新增的只是把同一个结果投影成跨格式共同合同 `ExtractedDocument`。
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import ParagraphInput
from books_to_kg.config import ParserConfig
from books_to_kg.epub.blocks import extract_blocks
from books_to_kg.epub.chapters import NormalizedChapters, normalize_chapters
from books_to_kg.epub.container import EpubContainer, read_container
from books_to_kg.epub.encryption import EncryptionVerdict, classify_encryption
from books_to_kg.epub.intervals import build_intervals
from books_to_kg.epub.nav import read_nav_targets
from books_to_kg.source_blocks import (
    ExtractedDocument,
    ExtractedSection,
    ExtractionDiagnostics,
    SourceBlock,
    SourcePosition,
)

SOURCE_FORMAT = "epub"
PARSER_PROFILE = "epub-v1"
EPUB_EXTENSIONS = frozenset({".epub"})


@dataclass(frozen=True)
class EpubExtraction:
    """EPUB 专属完整解析结果；`pipeline.py` 用它组装现有 `ParseResult`。"""

    container: EpubContainer
    normalized: NormalizedChapters
    paragraphs: tuple[ParagraphInput, ...]
    excluded_body_character_count: int
    invisible_characters_removed: int
    nav_target_count: int
    resolvable_nav_target_count: int
    nav_source: str
    encryption_verdict: EncryptionVerdict


def extract_epub(path: Path, config: ParserConfig) -> EpubExtraction:
    container = read_container(path, config)
    verdict = classify_encryption(container)

    if verdict is EncryptionVerdict.PROTECTED_CONTENT:
        return EpubExtraction(
            container=container,
            normalized=NormalizedChapters(chapters=(), excluded_hrefs=(), kind_counts={}),
            paragraphs=(),
            excluded_body_character_count=0,
            invisible_characters_removed=0,
            nav_target_count=0,
            resolvable_nav_target_count=0,
            nav_source="none",
            encryption_verdict=verdict,
        )

    targets, nav_source = read_nav_targets(container)
    intervals = build_intervals(container, targets)
    normalized = normalize_chapters(intervals)

    paragraphs: list[ParagraphInput] = []
    sanitized_removed = 0
    for chapter in normalized.chapters:
        for href in chapter.hrefs:
            texts, removed = extract_blocks(container.read_text(href), config)
            sanitized_removed += removed
            for text in texts:
                paragraphs.append(
                    ParagraphInput(
                        document_ref=href,
                        chapter_key=chapter.chapter_key,
                        text=text,
                        source_position=SourcePosition(kind="epub", payload={"href": href, "fragment": None}),
                    )
                )

    # 被排除文档也要量一次正文，否则无法判断"未编目内容占多少"
    excluded_characters = 0
    for href in normalized.excluded_hrefs:
        texts, removed = extract_blocks(container.read_text(href), config)
        sanitized_removed += removed
        excluded_characters += sum(len(text) for text in texts)

    return EpubExtraction(
        container=container,
        normalized=normalized,
        paragraphs=tuple(paragraphs),
        excluded_body_character_count=excluded_characters,
        invisible_characters_removed=sanitized_removed,
        nav_target_count=len(targets),
        resolvable_nav_target_count=sum(1 for target in targets if target.resolvable),
        nav_source=nav_source,
        encryption_verdict=verdict,
    )


def to_extracted_document(extraction: EpubExtraction) -> ExtractedDocument:
    """把 `EpubExtraction` 投影成跨格式共同合同，供 registry/parity 测试使用。"""
    blocks_by_chapter: dict[str, list[SourceBlock]] = {chapter.chapter_key: [] for chapter in extraction.normalized.chapters}
    for paragraph in extraction.paragraphs:
        blocks_by_chapter[paragraph.chapter_key].append(
            SourceBlock(
                document_ref=paragraph.document_ref,
                text=paragraph.text,
                position=paragraph.source_position,
            )
        )

    sections = tuple(
        ExtractedSection(
            section_key=chapter.chapter_key,
            title=chapter.title,
            order=chapter.order,
            blocks=tuple(blocks_by_chapter[chapter.chapter_key]),
        )
        for chapter in extraction.normalized.chapters
    )

    container = extraction.container
    return ExtractedDocument(
        source_format=SOURCE_FORMAT,
        parser_profile=PARSER_PROFILE,
        title=container.title,
        author=container.author,
        language=container.language,
        sections=sections,
        diagnostics=ExtractionDiagnostics(
            invisible_characters_removed=extraction.invisible_characters_removed,
            extra={
                "nav_source": extraction.nav_source,
                "nav_target_count": extraction.nav_target_count,
                "resolvable_nav_target_count": extraction.resolvable_nav_target_count,
                "excluded_body_character_count": extraction.excluded_body_character_count,
                "encryption_verdict": extraction.encryption_verdict.value,
            },
        ),
    )


class EpubAdapter:
    source_format = SOURCE_FORMAT
    parser_profile = PARSER_PROFILE

    def extract(self, path: Path, config: ParserConfig) -> ExtractedDocument:
        return to_extracted_document(extract_epub(path, config))

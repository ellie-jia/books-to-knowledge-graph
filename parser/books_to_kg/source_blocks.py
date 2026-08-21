"""跨格式共同内部合同。

每个 format adapter 只把不可信源文件转换成带稳定 `document_ref` 和物理位置的结构块；
章节归一化、Unicode 规范化、paragraph anchors、Book Package、资格判定和 workflow 仍由
本项目下游统一拥有，不属于这一层。

`document_ref` 是 anchor 身份的一部分，必须是格式内稳定的逻辑坐标：EPUB 使用规范化 href，
PDF 使用 `page/000001`，DOCX 使用 `word/document.xml`，HTML/text 使用单一文档 ref。
`source_position` 只用于展示与调试，不进入 anchorId。
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class SourcePosition:
    """格式各自的物理坐标；只用于展示/调试，不参与稳定身份计算。"""

    kind: str
    payload: dict[str, str | int | None]


@dataclass(frozen=True)
class SourceBlock:
    document_ref: str
    text: str
    position: SourcePosition


@dataclass(frozen=True)
class ExtractedSection:
    """一个归一化后的章节（或单文档 fallback 场景下的唯一 section）。"""

    section_key: str
    title: str
    order: int
    blocks: tuple[SourceBlock, ...]


@dataclass(frozen=True)
class ExtractionDiagnostics:
    """格式无关的诊断计数；格式专属诊断放在 `extra`，Task 7 会把它投影进
    `parse-report.json` 的 `formatDiagnostics.<format>`。"""

    invisible_characters_removed: int = 0
    extra: dict[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class ExtractedDocument:
    source_format: str
    parser_profile: str
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    diagnostics: ExtractionDiagnostics

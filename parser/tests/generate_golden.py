"""生成跨语言合同用的 golden Book Package。

内容全部为占位文本，不来自任何真实书籍。
"""

from dataclasses import replace
from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub, with_verdict
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

GOLDEN_CONFIG = replace(
    DEFAULT_PARSER_CONFIG, min_paragraph_count=3, min_body_character_count=10, min_nav_coverage_ratio=0.5
)
GOLDEN_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "book-package" / "contract"
FRACTIONAL_EXPONENT_CONFIG = replace(GOLDEN_CONFIG, min_nav_coverage_ratio=1e-7)
FRACTIONAL_EXPONENT_DIR = (
    Path(__file__).resolve().parents[2] / "fixtures" / "book-package" / "fractional-exponent"
)


def build_source(tmp_dir: Path) -> Path:
    return build_epub(
        tmp_dir / "contract.epub",
        docs=[
            FixtureDoc(href="text/cover.xhtml", paragraphs=("占位封面文字。",)),
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("占位第一段。", "占位第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("占位第三段。",)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/cover.xhtml"),
            NavPoint(label="第一章 占位", target="text/ch01.xhtml"),
            NavPoint(label="第二章 占位", target="text/ch02.xhtml"),
        ],
        title="Contract Fixture",
        author="Contract Author",
    )


def generate(target: Path, tmp_dir: Path) -> None:
    result = parse_epub(build_source(tmp_dir), book_key="contract-book", config=GOLDEN_CONFIG)
    verdict = evaluate_eligibility(result, GOLDEN_CONFIG)
    write_book_package(target, with_verdict(result, verdict.status, verdict.reason))


def generate_fractional_exponent(target: Path, tmp_dir: Path) -> None:
    """Pins Python's `1e-07` descriptor spelling for the TypeScript verifier."""
    result = parse_epub(
        build_source(tmp_dir), book_key="fractional-exponent-book", config=FRACTIONAL_EXPONENT_CONFIG
    )
    verdict = evaluate_eligibility(result, FRACTIONAL_EXPONENT_CONFIG)
    write_book_package(target, with_verdict(result, verdict.status, verdict.reason))


LOCK_NAME = "anchors.lock.json"


def generate_lock(target: Path, tmp_dir: Path) -> None:
    """golden lock：交给 TS 侧的 anchorsLockSchema 解析，钉住跨语言 lock 合同。"""
    from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
    from books_to_kg.resolver.lock import SourceLabelDeclaration, create_lock, write_lock

    result = parse_epub(build_source(tmp_dir), book_key="contract-book", config=GOLDEN_CONFIG)
    declarations = [
        SourceLabelDeclaration(
            label="contract-span",
            anchor_ids=tuple(a.anchor_id for a in result.anchors[:2]),
            quote_hint=result.anchors[0].text[:20],
        )
    ]
    write_lock(
        target / LOCK_NAME,
        create_lock(
            declarations,
            result.anchors,
            source_sha256=result.source_sha256,
            parser_fingerprint=result.parser_fingerprint,
            config=DEFAULT_RESOLVER_CONFIG,
        ),
    )


if __name__ == "__main__":
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        generate(GOLDEN_DIR, Path(tmp))
        generate_lock(GOLDEN_DIR, Path(tmp))
        generate_fractional_exponent(FRACTIONAL_EXPONENT_DIR, Path(tmp))
    print(f"golden written to {GOLDEN_DIR}")

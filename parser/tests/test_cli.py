import json

import pytest

from books_to_kg.cli import NotImplementedInPhase, build_parser, derive_book_key, main
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def test_parser_exposes_core_commands():
    parser = build_parser()
    args = parser.parse_args(["analyze", "data/books/negotiation"])
    assert args.command == "analyze"
    assert args.inputs == ["data/books/negotiation"]


def test_build_accepts_multiple_inputs_and_globs():
    parser = build_parser()
    args = parser.parse_args(["build", "a.epub", "b.epub"])
    assert args.inputs == ["a.epub", "b.epub"]


def test_update_accepts_a_route_key():
    parser = build_parser()
    args = parser.parse_args(["update", "negotiation-strategy--a13f2c"])
    assert args.command == "update"
    assert args.target == "negotiation-strategy--a13f2c"

def test_resolve_requires_collection_source_and_context():
    parser = build_parser()
    args = parser.parse_args([
        "resolve",
        "--collection",
        "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
        "--source",
        "fixture-alpha/deadlock-peripheral-issues",
        "--context",
        "span",
    ])
    assert args.command == "resolve"
    assert args.context == "span"


def test_resolve_fails_loudly_until_p0_d1():
    argv = [
        "resolve",
        "--collection",
        "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
        "--source",
        "fixture-alpha/deadlock-peripheral-issues",
        "--context",
        "span",
    ]
    with pytest.raises(NotImplementedInPhase) as excinfo:
        main(argv)
    assert "P0-D1" in str(excinfo.value)


def _book(tmp_path, name="sample.epub"):
    """只有 3 段，默认门槛（50 段 / 20000 字）下必然 degraded。"""
    return build_epub(
        tmp_path / name,
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def _ready_book(tmp_path, name="ready.epub"):
    """达到默认门槛的书：60 段、每段 400 字，共约 24,000 字。

    CLI 测试必须用真实门槛，不能靠注入宽松配置——那样就测不到"analyze 用的是
    DEFAULT_PARSER_CONFIG"这条合同。
    """
    paragraph = "这是一段用于测试的占位正文，需要足够长以越过正文字符下限。" * 13
    return build_epub(
        tmp_path / name,
        docs=[
            FixtureDoc(
                href=f"text/ch{index:02d}.xhtml",
                paragraphs=tuple(f"{paragraph}第{index}章第{n}段。" for n in range(20)),
            )
            for index in range(1, 4)
        ],
        nav_points=[
            NavPoint(label=f"第{index}章 占位", target=f"text/ch{index:02d}.xhtml")
            for index in range(1, 4)
        ],
    )


def test_derive_book_key_slugifies_ascii_filenames():
    assert derive_book_key("Advantage Negotiation.epub", "sha256:abcdef12") == "advantage-negotiation"


def test_derive_book_key_falls_back_to_hash_for_cjk_filenames():
    assert derive_book_key("优势谈判.epub", "sha256:abcdef1234") == "book-abcdef12"


def test_analyze_writes_a_book_package_for_a_ready_book(tmp_path):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    assert main(["analyze", str(source), "--out", str(out), "--book-key", "ready"]) == 0
    package = out / "books" / "ready"
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json", "parse-report.json"):
        assert (package / name).is_file(), name


def test_reanalysing_a_ready_book_as_degraded_removes_the_stale_package(tmp_path):
    """否则下游会继续读到上一次生成的、已经不再成立的来源。"""
    out = tmp_path / "compiled"
    ready = _ready_book(tmp_path)
    main(["analyze", str(ready), "--out", str(out), "--book-key", "same"])
    package = out / "books" / "same"
    assert (package / "anchors.json").is_file()

    degraded = _book(tmp_path, "degraded.epub")
    assert main(["analyze", str(degraded), "--out", str(out), "--book-key", "same"]) == 1
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert not (package / name).exists(), name
    assert (package / "parse-report.json").is_file()


def test_analyze_reports_eligibility(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    assert main(["analyze", str(source), "--out", str(out), "--book-key", "sample"]) == 1
    report = json.loads((out / "books" / "sample" / "parse-report.json").read_text(encoding="utf-8"))
    # 默认门槛下这本夹具太小，应报 degraded 而不是假装 ready
    assert report["traceabilityStatus"] == "degraded"
    assert report["unsupportedReason"] == "insufficient_content"
    assert report["paragraphCount"] == 3


def test_non_ready_books_do_not_get_a_book_package(tmp_path):
    """空章节或空 anchors 会违反 Book Package Schema；只写报告，不写非法产物。"""
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    package = out / "books" / "sample"
    assert (package / "parse-report.json").is_file()
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert not (package / name).exists(), name


def test_rejects_book_keys_that_escape_the_output_directory(tmp_path):
    source = _book(tmp_path)
    for bad in ["../escaped", "a/../../b", "Sample", "sample_key", ""]:
        with pytest.raises(SystemExit):
            main(["analyze", str(source), "--out", str(tmp_path / "out"), "--book-key", bad])


def test_same_named_epubs_in_different_folders_abort_instead_of_overwriting(tmp_path):
    first = tmp_path / "one"
    second = tmp_path / "two"
    first.mkdir()
    second.mkdir()
    _book(first, "same.epub")
    _book(second, "same.epub")
    out = tmp_path / "out"
    with pytest.raises(SystemExit, match="bookKey 冲突"):
        main(["analyze", str(first), str(second), "--out", str(out)])
    assert not out.exists(), "批次预检失败前不得写入第一本书的部分产物"


def test_duplicate_inputs_are_deduplicated(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    # 同一文件通过目录与显式路径各命中一次，不应触发 bookKey 冲突
    main(["analyze", str(tmp_path), str(source), "--out", str(out)])


def test_analyze_accepts_a_quoted_absolute_glob(tmp_path):
    """fish 未展开的带引号绝对 glob 也属于 CLI 声明支持的输入。"""
    source = _ready_book(tmp_path, "absolute-glob.epub")
    out = tmp_path / "compiled"
    pattern = str(tmp_path / "*.epub")
    assert main(["analyze", pattern, "--out", str(out)]) == 0
    assert source.is_file()
    assert any((out / "books").iterdir())


def test_analyze_records_byte_identical_rerun(tmp_path):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    report = json.loads((out / "books" / "sample" / "parse-report.json").read_text(encoding="utf-8"))
    assert report["byteIdenticalRerun"] is True
    assert report["traceabilityStatus"] == "ready"


def test_analyze_never_writes_outside_the_out_directory(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    written = {p for p in tmp_path.rglob("*") if p.is_file()}
    assert all(str(p).startswith(str(out)) or p == source for p in written)


def test_build_and_update_still_raise(tmp_path):
    for argv in (["build", "x"], ["update", "x"]):
        with pytest.raises(NotImplementedInPhase):
            main(argv)

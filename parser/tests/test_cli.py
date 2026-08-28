import json
import re
import shutil
import sys
from pathlib import Path

import pytest

from books_to_kg.cli import build_parser, derive_book_key, main
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

REPO_ROOT = Path(__file__).resolve().parents[2]
PARSER_DIR = REPO_ROOT / "parser"
MULTIFORMAT_FIXTURES = PARSER_DIR / "tests" / "fixtures" / "multiformat"


def test_parser_exposes_core_commands():
    parser = build_parser()
    args = parser.parse_args(["analyze", "data/books/negotiation"])
    assert args.command == "analyze"
    assert args.inputs == ["data/books/negotiation"]


def test_build_accepts_multiple_inputs_and_globs():
    parser = build_parser()
    args = parser.parse_args(["build", "a.epub", "b.epub", "--skill-name", "test-skill", "--workspace", "/abs"])
    assert args.inputs == ["a.epub", "b.epub"]


def test_update_accepts_a_route_key():
    parser = build_parser()
    args = parser.parse_args(["update", "negotiation-strategy--a13f2c", "--workspace", "/abs"])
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


def test_analyze_reports_a_package_reference_only_when_ready(tmp_path):
    out = tmp_path / "compiled"
    ready = _ready_book(tmp_path)
    assert main(["analyze", str(ready), "--out", str(out), "--book-key", "ready"]) == 0
    ready_report = json.loads((out / "books" / "ready" / "parse-report.json").read_text(encoding="utf-8"))
    assert re.match(r"^pkg_[0-9a-f]{64}$", ready_report["packageId"])
    assert ready_report["packageRoot"] == "compiled/books/ready"

    degraded = _book(tmp_path, "degraded.epub")
    assert main(["analyze", str(degraded), "--out", str(out), "--book-key", "degraded"]) == 1
    degraded_report = json.loads((out / "books" / "degraded" / "parse-report.json").read_text(encoding="utf-8"))
    assert degraded_report["packageId"] is None
    assert degraded_report["packageRoot"] is None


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
            main(["analyze", str(source), "--out", str(tmp_path / "compiled"), "--book-key", bad])


def test_same_named_epubs_in_different_folders_abort_instead_of_overwriting(tmp_path):
    first = tmp_path / "one"
    second = tmp_path / "two"
    first.mkdir()
    second.mkdir()
    _book(first, "same.epub")
    _book(second, "same.epub")
    out = tmp_path / "compiled"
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
    persistent_lock = tmp_path / ".work/locks/books/sample.lock"
    assert all(
        str(p).startswith(str(out)) or p in {source, persistent_lock}
        for p in written
    )
    assert persistent_lock.read_text(encoding="utf-8") == ""


def test_rejects_an_out_directory_not_named_compiled(tmp_path):
    # 回归测试：workspace_root 是从 --out 的父目录派生的，前提是 --out 恰好是
    # <workspace>/compiled——TypeScript lock-book 的 --workspace 与这里派生出的
    # workspace_root 才会指向同一个目录，两侧算出的写锁路径才会一致。一旦调用者
    # 传入任意自定义输出目录名，两边的锁路径就会各说各话，逐书排他锁形同虚设。
    source = _book(tmp_path)
    out = tmp_path / "custom-output-dir"
    with pytest.raises(SystemExit, match="compiled"):
        main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    assert not out.exists()


def test_analyze_writes_a_source_scan_report_alongside_the_book_package(tmp_path):
    # .rtf 停留在"被识别但没有 adapter"——Task 7 之后 .pdf 本身已经是 eligible_candidate
    # 格式，不能再用来断言 unsupported_format。
    ready = _ready_book(tmp_path)
    (tmp_path / "later.rtf").write_bytes(b"{\\rtf1 placeholder}")
    out = tmp_path / "compiled"
    main(["analyze", str(tmp_path), "--out", str(out)])
    report = json.loads((out / "source-scan-report.json").read_text(encoding="utf-8"))
    statuses = {entry["relativePath"]: entry["status"] for entry in report["files"]}
    assert statuses[ready.name] == "eligible_candidate"
    assert statuses["later.rtf"] == "unsupported_format"
    assert report["eligibleCandidateCount"] == 1
    assert report["unsupportedFormatCount"] == 1


@pytest.mark.parametrize(
    "filename,book_key,source_format",
    [
        ("structured-book.epub", "epub-book", "epub"),
        ("text-layer-book.pdf", "pdf-book", "pdf"),
        ("structured-book.docx", "docx-book", "docx"),
        ("structured-book.html", "html-book", "html"),
        ("plain-book.md", "text-book", "text"),
    ],
)
def test_analyze_end_to_end_for_each_first_batch_ready_format(tmp_path, filename, book_key, source_format):
    """真的走完整 CLI（不是直接调 parse_source），验证 Task 7 的格式检测 + 分发接线正确。
    先把夹具复制进 tmp_path：--workspace 省略时 workspace 从 --out 的父目录派生，输入必须
    落在 workspace 内部，扫描器才不会把仓库路径下的绝对路径当成"落在工作区之外"排除掉。"""
    source = tmp_path / filename
    source.write_bytes((MULTIFORMAT_FIXTURES / "ready" / filename).read_bytes())
    out = tmp_path / "compiled"
    exit_code = main(["analyze", str(source), "--out", str(out), "--book-key", book_key])
    assert exit_code == 0
    manifest = json.loads((out / "books" / book_key / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["sourceFormat"] == source_format
    assert manifest["traceabilityStatus"] == "ready"
    report = json.loads((out / "books" / book_key / "parse-report.json").read_text(encoding="utf-8"))
    assert report["sourceFormat"] == source_format
    assert report["traceabilityStatus"] == "ready"


def test_mixed_batch_fail_closed_never_silently_skips_the_bad_book(tmp_path):
    """确认候选中任一本不 ready，整个 analyze 命令必须返回非零；但每本书仍各自写出报告，
    不是"坏文件拖垮整批、什么都不写"——见规格 Task 7 §Step 4，明确拒绝 book-to-skill 的
    "跳过坏文件继续"。"""
    (tmp_path / "data" / "books").mkdir(parents=True)
    ready_target = tmp_path / "data" / "books" / "ready.epub"
    ready_target.write_bytes((MULTIFORMAT_FIXTURES / "ready" / "structured-book.epub").read_bytes())
    _book(tmp_path / "data" / "books", "tiny.epub")  # 3 段，必然 degraded
    out = tmp_path / "compiled"

    exit_code = main(["analyze", str(tmp_path / "data" / "books"), "--out", str(out)])

    assert exit_code != 0
    ready_report = json.loads((out / "books" / "ready" / "parse-report.json").read_text(encoding="utf-8"))
    tiny_report = json.loads((out / "books" / "tiny" / "parse-report.json").read_text(encoding="utf-8"))
    assert ready_report["traceabilityStatus"] == "ready"
    assert tiny_report["traceabilityStatus"] == "degraded"
    assert (out / "books" / "ready" / "manifest.json").is_file()
    assert not (out / "books" / "tiny" / "manifest.json").is_file()


def test_analyze_requires_an_absolute_workspace_when_provided(tmp_path):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    with pytest.raises(SystemExit, match="绝对路径"):
        main(["analyze", str(source), "--out", str(out), "--workspace", "relative/workspace"])


def test_analyze_workspace_allows_an_out_root_outside_compiled(tmp_path):
    """workflow 候选根形如 .work/collections/<runId>/compiled，不再要求 --out 恰好命名为 compiled。"""
    source = _ready_book(tmp_path)
    candidate_out = tmp_path / ".work" / "collections" / "run_test" / "compiled"
    assert main(["analyze", str(source), "--out", str(candidate_out), "--workspace", str(tmp_path)]) == 0
    assert (candidate_out / "books" / source.stem / "manifest.json").is_file()


def test_analyze_rejects_an_out_root_outside_the_explicit_workspace(tmp_path):
    source = _ready_book(tmp_path)
    outside_workspace = tmp_path / "workspace"
    outside_workspace.mkdir()
    escaping_out = tmp_path / "elsewhere" / "compiled"
    with pytest.raises(SystemExit, match="workspace"):
        main(
            [
                "analyze",
                str(source),
                "--out",
                str(escaping_out),
                "--workspace",
                str(outside_workspace),
            ]
        )
    assert not escaping_out.exists()


def test_analyze_with_explicit_workspace_resolves_relative_inputs_against_it_not_cwd(
    tmp_path, monkeypatch
):
    """三种不同 cwd 下，同一 --workspace 必须解析出相同的候选文件与产物。"""
    (tmp_path / "data" / "books").mkdir(parents=True)
    _ready_book(tmp_path / "data" / "books", "advantage.epub")
    out = tmp_path / "compiled"

    for cwd in (REPO_ROOT, PARSER_DIR, tmp_path.parent):
        if out.exists():
            shutil.rmtree(out)
        monkeypatch.chdir(cwd)
        exit_code = main(
            [
                "analyze",
                "data/books",
                "--out",
                str(out),
                "--workspace",
                str(tmp_path),
            ]
        )
        assert exit_code == 0, f"failed from cwd={cwd}"
        report = json.loads((out / "source-scan-report.json").read_text(encoding="utf-8"))
        assert [f["relativePath"] for f in report["files"]] == ["data/books/advantage.epub"]
        assert (out / "books" / "advantage" / "manifest.json").is_file()


#: `.resolve()` follows symlinks (e.g. macOS's `/tmp` -> `/private/tmp`) — pre-resolved here so
#: every assertion comparing against `build_typescript_argv`'s output compares like with like.
ABS_WORKSPACE = str(Path("/tmp/bkg-cli-grammar-fixture-workspace").resolve())


def test_build_and_update_reject_missing_targets(tmp_path):
    # Adapter 已接入真实 coordinator；不存在的输入/Collection 必须失败且不创建伪 run。
    for argv in (
        ["build", "x", "--skill-name", "test-skill", "--workspace", ABS_WORKSPACE],
        ["update", "x", "--workspace", ABS_WORKSPACE],
    ):
        assert main(argv) != 0


def _lock_internal_manifest(*, resolver_fp=None, chapter_hint="第1章 占位", quote_hint="占位正文"):
    from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG, resolver_fingerprint

    return json.dumps(
        {
            "schemaVersion": 1,
            "bookKey": "ready",
            "bookMapFingerprint": f"sha256:{'a' * 64}",
            "bookMapFileSha256": f"sha256:{'b' * 64}",
            "anchorResolverFingerprint": resolver_fp or resolver_fingerprint(DEFAULT_RESOLVER_CONFIG),
            "sources": [
                {
                    "label": "intro",
                    "chapterHint": chapter_hint,
                    "rangeHint": "p001-p001",
                    "quoteHint": quote_hint,
                }
            ],
        }
    ).encode("utf-8")


def _run_with_stdin(argv, data, monkeypatch, capsys):
    import io
    import types

    monkeypatch.setattr(sys, "stdin", types.SimpleNamespace(buffer=io.BytesIO(data)))
    exit_code = main(argv)
    captured = capsys.readouterr()
    return exit_code, captured.out, captured.err


def test_curate_lock_internal_exits_0_for_a_fully_resolved_manifest(tmp_path, monkeypatch, capsys):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "ready"])
    capsys.readouterr()  # 丢弃 analyze 的输出，只观察 lock-internal 本身

    exit_code, out_text, err_text = _run_with_stdin(
        [
            "curate",
            "lock-internal",
            "--book-key",
            "ready",
            "--compiled-root",
            str(out),
            "--source-manifest-stdin",
        ],
        _lock_internal_manifest(),
        monkeypatch,
        capsys,
    )
    assert exit_code == 0
    lock = json.loads(out_text)
    assert lock["intro"]["migration"]["status"] == "unchanged"
    assert "全部来源已解析" in err_text


def test_curate_lock_internal_exits_2_without_the_stdin_flag(tmp_path, monkeypatch, capsys):
    exit_code, out_text, err_text = _run_with_stdin(
        ["curate", "lock-internal", "--book-key", "ready", "--compiled-root", str(tmp_path)],
        b"",
        monkeypatch,
        capsys,
    )
    assert exit_code == 2
    assert out_text == ""


def test_curate_lock_internal_exits_2_for_an_invalid_book_key(tmp_path, monkeypatch, capsys):
    exit_code, out_text, _err_text = _run_with_stdin(
        [
            "curate",
            "lock-internal",
            "--book-key",
            "../escape",
            "--compiled-root",
            str(tmp_path),
            "--source-manifest-stdin",
        ],
        b"",
        monkeypatch,
        capsys,
    )
    assert exit_code == 2
    assert out_text == ""


def test_curate_lock_internal_exits_2_for_a_malformed_manifest(tmp_path, monkeypatch, capsys):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "ready"])
    capsys.readouterr()  # 丢弃 analyze 的输出，只观察 lock-internal 本身

    exit_code, out_text, err_text = _run_with_stdin(
        [
            "curate",
            "lock-internal",
            "--book-key",
            "ready",
            "--compiled-root",
            str(out),
            "--source-manifest-stdin",
        ],
        b"not json",
        monkeypatch,
        capsys,
    )
    assert exit_code == 2
    assert out_text == ""
    assert err_text != ""


def test_curate_lock_internal_never_writes_any_file(tmp_path, monkeypatch, capsys):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "ready"])
    before = {p for p in tmp_path.rglob("*") if p.is_file()}

    _run_with_stdin(
        [
            "curate",
            "lock-internal",
            "--book-key",
            "ready",
            "--compiled-root",
            str(out),
            "--source-manifest-stdin",
        ],
        _lock_internal_manifest(),
        monkeypatch,
        capsys,
    )
    after = {p for p in tmp_path.rglob("*") if p.is_file()}
    assert before == after


def test_resolver_fingerprint_prints_canonical_json(capsys):
    assert main(["resolver-fingerprint"]) == 0
    out = capsys.readouterr().out.strip()
    payload = json.loads(out)
    assert set(payload.keys()) == {"anchorResolverFingerprint"}
    assert re.fullmatch(r"resolver_[0-9a-f]{12}", payload["anchorResolverFingerprint"])
    # 无多余空白、键已排序（这里只有一个键，主要验证没有 pretty-print 空格）
    assert out == json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def test_resolver_fingerprint_is_deterministic(capsys):
    main(["resolver-fingerprint"])
    first = capsys.readouterr().out
    main(["resolver-fingerprint"])
    second = capsys.readouterr().out
    assert first == second


def test_resolver_fingerprint_contains_no_timestamp_or_local_path(capsys):
    main(["resolver-fingerprint"])
    out = capsys.readouterr().out
    assert "/" not in out
    assert "\\" not in out


def test_parser_capabilities_prints_canonical_json_for_every_source_format(capsys):
    assert main(["parser-capabilities", "--json"]) == 0
    out = capsys.readouterr().out.strip()
    payload = json.loads(out)
    assert set(payload["formats"]) == {"epub", "pdf", "docx", "html", "text", "rtf", "calibre_ebook"}
    for source_format in ("epub", "text", "html", "docx", "pdf"):
        entry = payload["formats"][source_format]
        assert entry["available"] is True
        assert entry["descriptor"]["sourceFormat"] == source_format
        assert entry["parserProfile"] == entry["descriptor"]["parserProfile"]
    assert payload["formats"]["rtf"]["available"] is False
    assert payload["formats"]["rtf"]["blockedReason"] == "format_not_enabled"
    # 无多余空白、键已排序
    assert out == json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def test_parser_capabilities_is_deterministic_and_carries_no_local_path(capsys):
    main(["parser-capabilities", "--json"])
    first = capsys.readouterr().out
    main(["parser-capabilities", "--json"])
    second = capsys.readouterr().out
    assert first == second
    assert "/Users" not in first
    assert "\\" not in first


def test_parser_capabilities_requires_the_json_flag():
    """当前唯一支持的输出形态是 --json；省略它就是调用方的错误，明确拒绝而不是猜测格式。"""
    with pytest.raises(SystemExit):
        build_parser().parse_args(["parser-capabilities"])

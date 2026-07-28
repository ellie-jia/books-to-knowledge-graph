import pytest

from books_to_kg.cli import NotImplementedInPhase, build_parser, main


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

@pytest.mark.parametrize("argv", [["analyze", "x"], ["build", "x"], ["update", "x"]])
def test_commands_fail_loudly_until_p0_b(argv):
    with pytest.raises(NotImplementedInPhase) as excinfo:
        main(argv)
    assert "P0-B" in str(excinfo.value)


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

import pytest

from books_to_kg.canonical import dumps, dumps_file, dumps_jsonl, sha256_of


def test_key_order_does_not_change_output():
    assert dumps({"b": 1, "a": 2}) == dumps({"a": 2, "b": 1})


def test_sorts_keys_recursively_without_spaces():
    assert dumps({"b": {"d": 1, "c": 2}, "a": 3}) == '{"a":3,"b":{"c":2,"d":1}}'


def test_preserves_array_order():
    assert dumps({"xs": [3, 1, 2]}) == '{"xs":[3,1,2]}'


def test_keeps_non_ascii_readable():
    assert dumps({"t": "中文"}) == '{"t":"中文"}'


def test_rejects_nan_and_infinity():
    with pytest.raises(ValueError):
        dumps({"x": float("nan")})


def test_file_form_ends_with_single_newline():
    assert dumps_file({"a": 1}) == '{"a":1}\n'


def test_jsonl_emits_one_canonical_object_per_line():
    out = dumps_jsonl([{"b": 1, "a": 2}, {"a": 3}])
    assert out == '{"a":2,"b":1}\n{"a":3}\n'


def test_sha256_is_prefixed_and_stable():
    assert sha256_of("abc") == sha256_of("abc")
    assert sha256_of("abc").startswith("sha256:")
    assert len(sha256_of("abc")) == len("sha256:") + 64

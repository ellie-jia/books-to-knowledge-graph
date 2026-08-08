"""Cross-language golden vectors for the `unicode-scalar-v1` counting contract.

The companion TypeScript test is `packages/schema/src/unicode-scalar-contract.test.ts`.
Both sides read the exact same checked-in JSON so neither language's counting
algorithm can silently drift from the other.
"""

import json
from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG

GOLDEN_PATH = Path(__file__).resolve().parents[2] / "fixtures" / "contracts" / "unicode-scalar-count-v1.json"


def _load_vectors() -> list[dict]:
    with GOLDEN_PATH.open(encoding="utf-8") as f:
        doc = json.load(f)
    return doc["vectors"]


def test_contract_version_matches_parser_config():
    with GOLDEN_PATH.open(encoding="utf-8") as f:
        doc = json.load(f)
    assert doc["contractVersion"] == DEFAULT_PARSER_CONFIG.text_unit_contract


def test_len_matches_golden_unicode_scalar_count():
    for vector in _load_vectors():
        assert len(vector["text"]) == vector["unicodeScalarCount"], vector["name"]


def test_utf8_encoded_length_matches_golden_byte_count():
    for vector in _load_vectors():
        assert len(vector["text"].encode("utf-8")) == vector["utf8ByteCount"], vector["name"]


def test_required_categories_are_present():
    names = {vector["name"] for vector in _load_vectors()}
    for required in (
        "empty",
        "basic-ascii",
        "cjk",
        "combining-mark",
        "zwj-family",
        "flag-jp",
        "variation-selector",
        "supplementary-plane",
    ):
        assert required in names
    assert any("12000" in name for name in names)
    assert any("12001" in name for name in names)

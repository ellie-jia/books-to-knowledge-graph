from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.blocks import extract_blocks, normalize_text, split_normalized_block


def _assert_valid_split(original: str, segments: tuple[str, ...]) -> None:
    """Shared invariants for every `split_normalized_block` result."""
    assert all(segment for segment in segments), "no segment may be empty"
    assert "".join(segments) == original, "segments must reconstruct the original byte-for-byte"
    for segment in segments:
        assert len(segment) <= DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars
        assert len(segment.encode("utf-8")) <= DEFAULT_PARSER_CONFIG.max_paragraph_utf8_bytes


def test_normalize_collapses_whitespace_and_strips():
    assert normalize_text("  甲   乙\n\n丙  ", DEFAULT_PARSER_CONFIG) == "甲 乙 丙"


def test_normalize_uses_nfc_not_nfkc():
    # NFKC 会把全角括号折成半角，那是改写原文
    assert normalize_text("（甲）", DEFAULT_PARSER_CONFIG) == "（甲）"
    # NFC 仍然合成组合字符
    assert normalize_text("é", DEFAULT_PARSER_CONFIG) == "é"


def test_extracts_paragraphs_in_document_order():
    html = "<html><body><p>第一段。</p><p>第二段。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("第一段。", "第二段。")


def test_headings_are_kept_as_blocks():
    html = "<html><body><h1>标题</h1><p>正文。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("标题", "正文。")


def test_list_items_and_blockquotes_are_blocks():
    # 列表项用两个字符：单字符会被 min_paragraph_characters 阈值过滤掉，
    # 那是 test_blocks_shorter_than_the_threshold_are_dropped 单独验证的行为。
    html = "<html><body><ul><li>甲。</li><li>乙。</li></ul><blockquote>引文。</blockquote></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("甲。", "乙。", "引文。")


def test_inline_markup_is_flattened_into_one_block():
    html = "<html><body><p>前<em>重点</em>后</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("前重点后",)


def test_script_and_style_content_is_dropped():
    html = "<html><body><script>var x=1;</script><style>p{}</style><p>正文。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("正文。",)


def test_blocks_shorter_than_the_threshold_are_dropped():
    html = "<html><body><p>甲</p><p>足够长的一段正文。</p></body></html>"
    # min_paragraph_characters 默认 2
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("足够长的一段正文。",)


def test_entities_are_decoded():
    html = "<html><body><p>A&amp;B&#65;</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("A&BA",)


def test_nested_block_inside_div_is_not_double_counted():
    html = "<html><body><div><p>只算一次。</p></div></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("只算一次。",)


def test_div_with_direct_text_becomes_a_block():
    html = "<html><body><div>裸文本段落。</div></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("裸文本段落。",)


def test_invisible_characters_are_removed_and_counted():
    html = "<html><body><p>甲​乙丙。</p></body></html>"
    blocks, removed = extract_blocks(html, DEFAULT_PARSER_CONFIG)
    assert "​" not in blocks[0]
    assert removed >= 1


def test_extraction_is_deterministic():
    html = "<html><body><p>甲。</p><p>乙。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG) == extract_blocks(html, DEFAULT_PARSER_CONFIG)


def test_split_leaves_a_block_at_exactly_the_scalar_boundary_untouched():
    text = "x" * DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert segments == (text,)


def test_split_one_scalar_over_the_boundary_splits_into_two():
    text = "x" * (DEFAULT_PARSER_CONFIG.max_paragraph_unicode_scalars + 1)
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert len(segments) == 2
    _assert_valid_split(text, segments)


def test_split_prefers_the_last_sentence_boundary_in_the_latter_half():
    # 9 characters per sentence, well past the scalar cap once repeated.
    sentence = "这是一段测试文字。"
    text = sentence * 1400
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert len(segments) >= 2
    _assert_valid_split(text, segments)
    # A sentence ender exists throughout the admissible range, so the deterministic
    # maximal-boundary fallback must never fire here — every cut lands after "。".
    for segment in segments[:-1]:
        assert segment.endswith("。")
        assert len(segment) % len(sentence) == 0


def test_split_byte_boundary_falls_back_to_the_maximal_cut_with_no_sentence_ending():
    # Supplementary-plane emoji: 1 scalar, 4 UTF-8 bytes, no sentence-ending characters at all.
    # 9,001 copies stay under the scalar cap (9,001 < 12,000) but exceed the byte cap
    # (9,001 * 4 = 36,004 > 36,000), so this exercises the byte-driven branch in isolation,
    # with the deterministic "cut at the maximal admissible boundary" fallback.
    text = "\U0001F600" * 9_001
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert len(segments) == 2
    assert segments[0] == "\U0001F600" * 9_000
    assert segments[1] == "\U0001F600"
    _assert_valid_split(text, segments)


def test_split_never_breaks_inside_one_scalar_for_emoji_zwj_sequences():
    zwj = "\u200d"
    family = "\U0001F468" + zwj + "\U0001F469" + zwj + "\U0001F467" + zwj + "\U0001F466"  # 7 scalars, one grapheme cluster
    text = family * 1_800
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert len(segments) >= 2
    _assert_valid_split(text, segments)
    # Every scalar in every segment must still be one of the family sequence's own code
    # points — proof no segment starts or ends mid multi-codepoint sequence in a way that
    # introduces or loses a scalar.
    for segment in segments:
        assert all(char in family for char in segment)


def test_split_never_breaks_inside_one_scalar_for_combining_mark_runs():
    base = "e"
    combining = "\u0301" * 15_000  # far past both caps once combined with the base scalar
    text = base + combining
    segments = split_normalized_block(text, DEFAULT_PARSER_CONFIG)
    assert len(segments) >= 2
    _assert_valid_split(text, segments)
    assert segments[0][0] == base


def test_split_is_deterministic_across_five_runs():
    text = ("这是一段测试文字。" * 1400) + ("\U0001F600" * 9_001) + ("\u0301" * 15_000)
    results = [split_normalized_block(text, DEFAULT_PARSER_CONFIG) for _ in range(5)]
    assert all(result == results[0] for result in results)


def test_split_of_empty_text_returns_no_segments():
    assert split_normalized_block("", DEFAULT_PARSER_CONFIG) == ()

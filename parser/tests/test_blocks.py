from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.blocks import extract_blocks, normalize_text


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

from books_to_kg.epub.container import read_container
from books_to_kg.epub.encryption import EncryptionVerdict, classify_encryption
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

IDPF_OBFUSCATION = "http://www.idpf.org/2008/embedding"
ADOBE_OBFUSCATION = "http://ns.adobe.com/pdf/enc#RC"
REAL_ENCRYPTION = "http://www.w3.org/2001/04/xmlenc#aes256-cbc"


def _epub(tmp_path, **kwargs):
    return build_epub(
        tmp_path / "b.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        **kwargs,
    )


def test_no_encryption_declaration_is_readable(tmp_path):
    verdict = classify_encryption(read_container(_epub(tmp_path)))
    assert verdict == EncryptionVerdict.READABLE


def test_idpf_font_obfuscation_stays_readable(tmp_path):
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("fonts/a.otf",), encryption_algorithm=IDPF_OBFUSCATION)
    )
    assert classify_encryption(container) == EncryptionVerdict.FONT_OBFUSCATION_ONLY


def test_adobe_font_obfuscation_stays_readable(tmp_path):
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("fonts/a.otf",), encryption_algorithm=ADOBE_OBFUSCATION)
    )
    assert classify_encryption(container) == EncryptionVerdict.FONT_OBFUSCATION_ONLY


def test_encrypted_spine_document_is_protected(tmp_path):
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("text/ch01.xhtml",), encryption_algorithm=REAL_ENCRYPTION)
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_unknown_algorithm_on_spine_is_protected(tmp_path):
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("text/ch01.xhtml",), encryption_algorithm="urn:example:mystery")
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_font_algorithm_on_a_non_font_resource_is_protected(tmp_path):
    """"不在 spine 里"不等于"是字体"。

    只排除 spine 的话，图片顶着字体算法也能通过，于是我们声称"只混淆了字体"，
    但从没验证过这一点。判定要靠受控扩展名或 manifest media type。
    """
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("images/x.png",), encryption_algorithm=IDPF_OBFUSCATION)
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_unknown_algorithm_on_non_spine_resource_is_protected(tmp_path):
    """未知算法即使不在 spine 上，也可能让正文边界不可信——按规格保守判定。"""
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("images/x.png",), encryption_algorithm="urn:example:mystery")
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_font_algorithm_pointing_at_spine_content_is_protected(tmp_path):
    """已知字体算法指向正文，说明声明本身不可信——不能据算法就判可读。"""
    container = read_container(
        _epub(tmp_path, encrypted_hrefs=("text/ch01.xhtml",), encryption_algorithm=IDPF_OBFUSCATION)
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_mixed_declarations_take_the_protected_verdict(tmp_path):
    container = read_container(
        _epub(
            tmp_path,
            encrypted_hrefs=("fonts/a.otf", "text/ch01.xhtml"),
            encryption_algorithm=IDPF_OBFUSCATION,
        )
    )
    assert classify_encryption(container) == EncryptionVerdict.PROTECTED_CONTENT


def test_verdict_never_asserts_a_legal_conclusion():
    for verdict in EncryptionVerdict:
        assert "drm" not in verdict.value.lower()

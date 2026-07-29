"""加密声明分类。

规格 §8.2：产品只处理标准 Parser 可以直接读取的正文，不提供、集成或指导规避访问控制。
本模块只做**技术可读性**分类，不作任何法律判断，枚举值刻意不含 "drm" 字样。
"""

from __future__ import annotations

import posixpath
import re
from enum import Enum
from urllib.parse import unquote

from books_to_kg.epub.container import EpubContainer

ENCRYPTION_PATH = "META-INF/encryption.xml"

#: 标准字体混淆算法。它们只影响字体资源，正文照常可读。
FONT_OBFUSCATION_ALGORITHMS = frozenset(
    {
        "http://www.idpf.org/2008/embedding",
        "http://ns.adobe.com/pdf/enc#RC",
    }
)

#: 受控的字体资源判定。任一信号成立即认定为字体。
FONT_EXTENSIONS = frozenset({".otf", ".ttf", ".ttc", ".otc", ".woff", ".woff2"})
FONT_MEDIA_TYPES = frozenset(
    {
        "application/font-sfnt",
        "application/font-woff",
        "application/vnd.ms-opentype",
        "application/x-font-otf",
        "application/x-font-ttf",
        "font/otf",
        "font/ttf",
        "font/woff",
        "font/woff2",
    }
)


class EncryptionVerdict(Enum):
    READABLE = "readable"
    FONT_OBFUSCATION_ONLY = "font_obfuscation_only"
    PROTECTED_CONTENT = "protected_content"


#: 一条加密声明：算法 + 它保护的资源。
_ENCRYPTED_DATA = re.compile(
    r"<[^>]*EncryptedData\b.*?</[^>]*EncryptedData>", re.IGNORECASE | re.DOTALL
)
_ALGORITHM = re.compile(r'Algorithm=["\']([^"\']+)["\']', re.IGNORECASE)
_CIPHER_URI = re.compile(r'CipherReference[^>]*URI=["\']([^"\']+)["\']', re.IGNORECASE)


def _is_font(container: EpubContainer, href: str) -> bool:
    """确认目标**确实是字体**，而不只是"不在 spine 里"。

    只排除 spine 会让图片等资源顶着字体算法通过，于是我们声称"只混淆了字体"，
    但其实并没有验证过这一点。扩展名与 manifest media type 任一成立即认定为字体。
    """
    media_type = container.manifest_media_types.get(href, "").split(";")[0].strip().lower()
    if media_type in FONT_MEDIA_TYPES or media_type.startswith("font/"):
        return True
    return posixpath.splitext(href)[1].lower() in FONT_EXTENSIONS


def classify_encryption(container: EpubContainer) -> EncryptionVerdict:
    if ENCRYPTION_PATH not in container.all_names:
        return EncryptionVerdict.READABLE

    raw = container.read_text(ENCRYPTION_PATH)
    blocks = _ENCRYPTED_DATA.findall(raw)
    if not blocks:
        # 有声明文件但读不出任何条目：正文边界不可信，保守判定
        return EncryptionVerdict.PROTECTED_CONTENT

    spine_hrefs = {item.href for item in container.linear_spine}

    for block in blocks:
        algorithm_match = _ALGORITHM.search(block)
        if algorithm_match is None:
            return EncryptionVerdict.PROTECTED_CONTENT
        algorithm = algorithm_match.group(1)

        targets = [unquote(uri.lstrip("/")) for uri in _CIPHER_URI.findall(block)]
        if not targets:
            # 算法已知但不知道保护了什么，同样不能断言正文可读
            return EncryptionVerdict.PROTECTED_CONTENT

        if algorithm not in FONT_OBFUSCATION_ALGORITHMS:
            return EncryptionVerdict.PROTECTED_CONTENT

        # 已知的字体混淆算法若指向 spine 正文，说明声明本身不可信
        if any(target in spine_hrefs for target in targets):
            return EncryptionVerdict.PROTECTED_CONTENT

        # 指向非字体资源同样说明声明不可信——此时无法断言"只有字体被混淆"
        if not all(_is_font(container, target) for target in targets):
            return EncryptionVerdict.PROTECTED_CONTENT

    return EncryptionVerdict.FONT_OBFUSCATION_ONLY

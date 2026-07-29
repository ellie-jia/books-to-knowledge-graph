"""Anchor Resolver 配置与 fingerprint。

与 Parser fingerprint 严格分离（规格 §8.2）：
Parser fingerprint 决定 Book Package 能否重复生成；
Resolver fingerprint 决定 source label 如何可重复地迁移到当前地址。

V1 不含任何相似度设置——`changed` 由幸存邻居的确定性推断产生，不做语义相似度判断。
"""

from __future__ import annotations

import hashlib
import re
import sys
import unicodedata
from dataclasses import asdict, dataclass

from books_to_kg.canonical import dumps

RESOLVER_ALGORITHM_VERSION = "1.0.0"

_PUNCTUATION = re.compile(r"[^\w\s]", re.UNICODE)
_WHITESPACE = re.compile(r"\s+")


@dataclass(frozen=True)
class ResolverConfig:
    #: 匹配用规范化的版本标识（用于 quoteHint 交叉校验）。
    normalization_version: str = "resolver-nfkc-v1"
    #: 候选排序与截断规则的版本标识。
    candidate_report_version: str = "ordered-by-paragraph-v1"
    #: 诊断输出中最多列出的候选数。**只影响报告，绝不改变迁移结论。**
    max_reported_candidates: int = 10


DEFAULT_RESOLVER_CONFIG = ResolverConfig()


def normalize_for_matching(text: str) -> str:
    """匹配用规范化：比存储规范化宽松。

    NFKC 会把全角折成半角、合字拆开——用于**匹配**是对的，
    用于存储会改写原文（见 Task 9）。两者不能混用。
    """
    folded = unicodedata.normalize("NFKC", text).casefold()
    without_punctuation = _PUNCTUATION.sub(" ", folded)
    return _WHITESPACE.sub(" ", without_punctuation).strip()


def fingerprint_payload(config: ResolverConfig) -> dict:
    return {
        "resolverAlgorithmVersion": RESOLVER_ALGORITHM_VERSION,
        "config": asdict(config),
        # NFKC 结果依赖 Unicode 数据版本
        "unicodedataVersion": unicodedata.unidata_version,
        # 只到 minor：Option C 没有版本敏感的 stdlib 行为，进 patch 会制造无意义 lock diff
        "pythonVersion": f"{sys.version_info.major}.{sys.version_info.minor}",
    }


def resolver_fingerprint(config: ResolverConfig) -> str:
    digest = hashlib.sha256(dumps(fingerprint_payload(config)).encode("utf-8")).hexdigest()
    return f"resolver_{digest[:12]}"

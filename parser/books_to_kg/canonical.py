"""确定性序列化。所有落盘产物必须经过这里。

与 TypeScript 侧 `packages/compiler/src/canonical-json.ts` 保持同一约定：
键递归排序、无多余空白、拒绝会导致静默丢字段的值。
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Iterable


def _check(value: Any, path: str) -> None:
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        raise ValueError(f"canonical: {path} 必须是有限数值")
    if isinstance(value, dict):
        for key, child in value.items():
            if not isinstance(key, str):
                raise TypeError(f"canonical: {path} 的键必须是字符串")
            _check(child, f"{path}.{key}")
    elif isinstance(value, (list, tuple)):
        for index, child in enumerate(value):
            _check(child, f"{path}[{index}]")


def dumps(value: Any) -> str:
    """canonical JSON：键排序、无空白、保留非 ASCII 可读。"""
    _check(value, "$")
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def dumps_file(value: Any) -> str:
    """落盘用：canonical JSON 加单个结尾换行，便于 git diff。"""
    return dumps(value) + "\n"


def dumps_jsonl(rows: Iterable[Any]) -> str:
    """每行一个 canonical 对象，LF 结尾。"""
    return "".join(dumps(row) + "\n" for row in rows)


def sha256_of(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()

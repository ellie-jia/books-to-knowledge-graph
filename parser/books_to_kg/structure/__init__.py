"""格式无关的结构边界检测：标题识别（headings.py）与章节切分（sections.py）。

供 text/HTML 等新 adapter 共用；不属于任何单一格式，也不属于跨格式共同合同本身
（那是 source_blocks.py 的职责）。
"""

from __future__ import annotations

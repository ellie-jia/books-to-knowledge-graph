"""让 `tests.fixtures` 可导入，并提供公共夹具。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

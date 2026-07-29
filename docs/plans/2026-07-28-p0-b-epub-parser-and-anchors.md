# P0-B 确定性 EPUB Parser 与锚点能力 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让两本真实 EPUB 样书产出逐字节可复现的 Book Package（章节、段落、paragraph 级 anchorId），并实现 source label 从 lock 迁移到当前地址的完整能力，通过 Gate 0。

**Architecture:** Python 侧新建结构感知解析层，架在 `book-to-skill` 的格式读取与依赖探测之上。解析链路是 `EPUB container → OPF/linear spine → NCX/nav target → nav 区间映射 → 章节归一化 → HTML block 提取 → anchorId`。锚点身份与迁移完全分离：Parser fingerprint 决定 Book Package 能否重复生成，Anchor Resolver fingerprint 决定 source label 如何可重复地迁移。TypeScript 侧的 Zod schema 是跨语言合同的唯一权威，Python 产物必须通过它验证。

**Tech Stack:** Python 3.12 + uv + pytest 8；仅使用标准库 `zipfile` / `xml.etree.ElementTree` / `html.parser` / `hashlib` / `unicodedata` 作为解析后端（确定性要求单一后端，见 §8.2）；跨语言合同验证复用已有的 `@bkg/schema` + Vitest。

---

## 已确认的 traceabilityStatus 合同

P0-A 已提交的枚举（`packages/schema/src/primitives.ts:72`）是：

```ts
export const traceabilityStatusSchema = z.enum(["ready", "degraded", "unsupported"]);
```

规格 §8.2 已与该枚举统一：

```markdown
- spine 正文被加密：标记 `traceabilityStatus=unsupported`，并在 `parse-report.json` 写入
  `unsupportedReason=protected_content`，中止该书；
```

`traceabilityStatus` 是入库闸门结果，不合格原因写入本地 `parse-report.json` 的
`unsupportedReason`。新增诊断原因不扩展闸门枚举，避免无意义的跨语言 schema 变更。

---

## 范围边界

**本阶段做：**

- 复用 `book-to-skill` 的文本清理（含 attribution）；依赖探测留到支持 PDF/DOCX 时再 vendor
- EPUB 结构感知解析：OPF/linear spine、NCX/nav、nav→区间映射、章节归一化、段落提取
- 加密分类：区分标准字体混淆与受保护正文
- paragraph 级 `anchorId` + 上下文指纹
- Parser fingerprint、canonical serialization、byte-identical 复跑
- `ready` 判定与 `parse-report.json`
- `analyze` 入库资格预检
- Anchor Resolver fingerprint 与 source label 迁移（`unchanged/moved/changed/ambiguous/missing`）
- `anchors.lock.json` 读写与迁移
- 跨语言合同测试：Python 产物必须通过 `@bkg/schema` 的 Zod 校验

**本阶段不做：**

| 能力 | 归属 |
|---|---|
| 真实 `book-map.yaml` 与真实 `anchors.lock.json` 内容 | P0-C（本阶段只用测试 source label 覆盖五种迁移状态） |
| `identity.lock.json`（不是 Parser 产物） | P0-D1 候选 / P0-D3 提交 |
| PDF / DOCX / HTML 的结构感知解析 | P1 |
| `build` / `update` 命令的完整实现 | P0-C 起逐步接线 |
| 本地 source resolver CLI（`resolve` 子命令） | P0-D1 |

**Gate 0 通过标准（来自规格 §13）：**

1. 两本 EPUB 的 `chapters.json`、`paragraphs.jsonl`、`anchors.json` 重复运行逐字节一致；
2. 测试 source label 可以解析、迁移并返回正确原文，五种状态全部覆盖；
3. 随机抽查的 anchorId 可以返回正确章节与段落；
4. 两本书均达到 `sourceGranularity=paragraph`、`traceabilityStatus=ready`。

---

## 关键设计决定

**1｜单一解析后端，全部走标准库。**
规格要求「同一 fingerprint 只能选择同一 HTML/EPUB 解析后端」。`BeautifulSoup` 会依运行环境选择 `lxml`/`html.parser`/`html5lib`，同一份 HTML 可能产出不同文本。因此核心路径固定使用 `zipfile` + `xml.etree.ElementTree` + `html.parser`，后端标识写入 fingerprint。`book-to-skill` 的 `dependencies.py` 仍然复用，用于未来格式的可选依赖探测，不用于 EPUB 主路径。

**2｜两级文本规范化，不要混用。**

| 用途 | 规范化 | 理由 |
|---|---|---|
| 落盘的 `paragraphs.jsonl.text` | NFC + 折叠空白 + 去首尾 | 这是要展示给用户的**原文**，NFKC 会把 `ﬁ→fi`、全角→半角，属于改写原文 |
| `textHash` 的输入 | 同上（与落盘文本一致） | 锚点身份必须与用户看到的文本对应 |
| `author_term` 子串匹配（P0-C 用） | NFKC + 大小写折叠 + 标点归一 | 匹配需要宽松，见规格 §7.4 |

**3｜`chapterKey` 是显示顺序，不是身份。**
锚点身份是 `hash(spineHref, textHash, occurrenceIndex)`，不含 `chapterKey`。章节归一化规则变化时 `chapterKey` 会变，但 anchorId 不变——这正是 §8.2 要的性质。

**4｜测试用合成 EPUB，不用样书。**
`data/books/*.epub` 已被 `.gitignore` 忽略且受版权保护，不能进测试夹具。Task 2 建一个程序化 EPUB 构造器，为每个场景（字体混淆、正文加密、Calibre split、未编目 spine、同章重复段落）现场生成最小 EPUB。样书只在 Task 20 的 Gate 0 里使用，且不进版本控制。

---

## 文件结构

```text
parser/
├── pyproject.toml                        修改：Task 1 加 dev 依赖
├── books_to_kg/
│   ├── cli.py                            修改：Task 13 接线 analyze
│   ├── vendor/                           Task 1：来自 book-to-skill 的复用代码
│   │   ├── __init__.py
│   │   ├── dependencies.py
│   │   └── sanitize.py
│   ├── config.py                         Task 3：ParserConfig 与 Parser fingerprint
│   ├── canonical.py                      Task 3：canonical JSON / JSONL 序列化
│   ├── epub/
│   │   ├── __init__.py
│   │   ├── container.py                  Task 4：OPF、manifest、linear spine
│   │   ├── encryption.py                 Task 5：加密分类
│   │   ├── nav.py                        Task 6：NCX / nav target 提取
│   │   ├── intervals.py                  Task 7：nav target → spine 区间
│   │   ├── chapters.py                   Task 8：章节归一化与分类
│   │   └── blocks.py                     Task 9：HTML block → 段落
│   ├── anchors.py                        Task 10：anchorId 与上下文指纹
│   ├── package_writer.py                 Task 11：Book Package 落盘
│   ├── eligibility.py                    Task 12：ready 判定
│   ├── report.py                         Task 12：parse-report
│   ├── pipeline.py                       Task 11：串起解析全链路
│   └── resolver/
│       ├── __init__.py
│       ├── config.py                     Task 15：Resolver config 与 fingerprint
│       ├── match.py                      Task 16–18：三级匹配
│       └── lock.py                       Task 19：anchors.lock 读写与迁移
└── tests/
    ├── conftest.py                       Task 2
    ├── fixtures/epub_builder.py          Task 2：程序化 EPUB 构造器
    ├── test_cli.py                       已存在，Task 13 修改
    ├── test_container.py                 Task 4
    ├── test_encryption.py                Task 5
    ├── test_nav.py                       Task 6
    ├── test_intervals.py                 Task 7
    ├── test_chapters.py                  Task 8
    ├── test_blocks.py                    Task 9
    ├── test_anchors.py                   Task 10
    ├── test_pipeline.py                  Task 11
    ├── test_eligibility.py               Task 12
    ├── test_resolver_match.py            Task 16–18
    ├── test_resolver_lock.py             Task 19
    └── test_gate0.py                     Task 20（默认跳过，需样书）

packages/schema/src/
└── book-package-contract.test.ts         Task 14：跨语言合同测试
```

---

## 任务索引

| Task | 内容 | 规格锚点 |
|---|---|---|
| 1 | vendor `book-to-skill` 文本清理与 attribution | §8.2、§15 |
| 2 | 合成 EPUB 构造器（测试基础设施） | 关键设计决定 4 |
| 3 | ParserConfig、Parser fingerprint、canonical 序列化 | §8.2 fingerprint |
| 4 | EPUB container：OPF、manifest、linear spine | §8.2 |
| 5 | 加密分类：字体混淆 vs 受保护正文 | §8.2 受保护 EPUB 边界 |
| 6 | NCX / nav target 提取 | §8.2 |
| 7 | nav target → spine 区间映射与未编目处理 | §8.2 |
| 8 | 章节归一化与前言/部分/章/节分类 | §8.2 |
| 9 | HTML block 提取与文本规范化 | §8.2、设计决定 2 |
| 10 | anchorId 与上下文指纹 | §8.2 段落地址 |
| 11 | Book Package 落盘与 byte-identical 复跑 | §8.2 |
| 12 | `ready` 判定与 `parse-report.json` | §8.2 来源粒度与入库资格 |
| 13 | `analyze` 命令接线 | §8.1 入库资格预检 |
| 14 | 跨语言合同测试（Python 产物 → Zod 校验） | §8.2、P0-A schema |
| 15 | Anchor Resolver config 与 fingerprint | §8.2 |
| 16 | Resolver：精确 hash 匹配（unchanged / moved） | §8.2 迁移顺序 1 |
| 17 | Resolver：同文候选的上下文消歧 | §8.2 迁移顺序 2 |
| 18 | Resolver：幸存邻居间隙推断（changed / ambiguous / missing） | §8.2 迁移顺序 3–5 |
| 19 | `anchors.lock.json` 读写与迁移 | §8.2 Source label 与 anchor lock |
| 20 | Gate 0：两本样书端到端 | §13 Gate 0 |

**跨任务一致性约定：**

- 所有落盘 JSON 经 `canonical.dumps()` 序列化：键排序、`ensure_ascii=False`、`separators=(",", ":")`、LF 结尾；
- `anchorId` 形如 `pa_` + 12 位十六进制，与 P0-A 的 `anchorIdSchema`（`^pa_[a-z0-9]+$`）兼容；
- 所有 hash 值形如 `sha256:` + 64 位十六进制，与 P0-A 的 `sha256Schema` 一致；
- 生成时间、机器路径、耗时只允许出现在 `parse-report.json`；
- 每个纯函数模块不做 I/O，文件读写只在 `pipeline.py`、`package_writer.py`、`resolver/lock.py`；
- Python 侧不重复实现 Zod 规则，跨语言一致性由 Task 14 的合同测试保证。

---

## Task 1：复用 `book-to-skill` 模块与 attribution

**Files:**
- Create: `parser/books_to_kg/vendor/__init__.py`
- Create: `parser/books_to_kg/vendor/sanitize.py`
- Modify: `THIRD-PARTY-NOTICES.md`
- Test: `parser/tests/test_vendor.py`

- [ ] **Step 1: 只复制 `sanitize.py`**

```bash
mkdir -p parser/books_to_kg/vendor
cp /Users/yijing/projects/OpenSourceProjects/book-to-skill/book_to_skill/sanitize.py \
   parser/books_to_kg/vendor/sanitize.py
```

> **不 vendor `dependencies.py`。** 按设计决定 1，EPUB 主路径全走标准库，它在 P0-B 没有
> 任何消费者；而且它 `from book_to_skill.config import ...`，搬进 vendor 后直接 ImportError。
> 引入一个用不上又导不进的模块是纯负债。将来支持 PDF/DOCX 需要可选依赖探测时再单独 vendor，
> 届时连同它依赖的 `config.py` 一起搬。

- [ ] **Step 2: 在文件头部加 attribution**

在 `sanitize.py` 的**最顶部**（早于任何 import）插入：

```python
# Vendored from book-to-skill.
# Copyright (c) 2025 virgiliojr94. Licensed under the MIT License.
# Full license text: licenses/book-to-skill-LICENSE.md
# Modifications: relocated into books_to_kg.vendor; no behavioural change.
```

- [ ] **Step 3: 创建 `vendor/__init__.py`**

```python
"""Vendored third-party code.

来自 book-to-skill（MIT，Copyright (c) 2025 virgiliojr94）。
本目录只做搬运与包路径调整，不改变行为；本项目自有逻辑一律不写在这里。
"""
```

- [ ] **Step 4: 写测试**

`parser/tests/test_vendor.py`:

```python
from pathlib import Path

VENDOR = Path(__file__).resolve().parents[1] / "books_to_kg" / "vendor"


def test_vendored_file_carries_attribution():
    head = (VENDOR / "sanitize.py").read_text(encoding="utf-8")[:400]
    assert "book-to-skill" in head
    assert "virgiliojr94" in head
    assert "MIT" in head


def test_sanitize_exposes_the_expected_signature():
    """实际函数是 sanitize_extracted_text(text) -> (text, removed_count)。"""
    from books_to_kg.vendor.sanitize import sanitize_extracted_text

    cleaned, removed = sanitize_extracted_text("正常文本")
    assert cleaned == "正常文本"
    assert removed == 0


def test_sanitize_removes_invisible_characters_and_counts_them():
    from books_to_kg.vendor.sanitize import sanitize_extracted_text

    cleaned, removed = sanitize_extracted_text("甲\u200b乙")
    assert "\u200b" not in cleaned
    assert removed >= 1


def test_dependencies_module_is_not_vendored():
    """它在 P0-B 没有消费者，且导入 book_to_skill.config，搬过来会直接坏掉。"""
    assert not (VENDOR / "dependencies.py").exists()


def test_license_file_exists():
    repo_root = Path(__file__).resolve().parents[2]
    assert (repo_root / "licenses" / "book-to-skill-LICENSE.md").is_file()
```

- [ ] **Step 5: 运行**

Run: `uv run --directory parser pytest tests/test_vendor.py -v`
Expected: 5 passed。

- [ ] **Step 6: 更新第三方声明**

把 `THIRD-PARTY-NOTICES.md` 里那张空表替换为：

```markdown
| 本项目文件 | 来源文件 | 改造说明 |
|---|---|---|
| `parser/books_to_kg/vendor/sanitize.py` | `book_to_skill/sanitize.py` | 仅迁移包路径，无行为改动 |
```

- [ ] **Step 7: 提交**

```bash
git add parser/books_to_kg/vendor parser/tests/test_vendor.py THIRD-PARTY-NOTICES.md
git commit -m "chore(parser): vendor book-to-skill text sanitisation"
```

---

## Task 2：合成 EPUB 构造器

样书受版权保护且已被 `.gitignore` 排除，不能作为测试夹具。所有单元测试用现场构造的最小 EPUB。

**Files:**
- Create: `parser/tests/fixtures/__init__.py`
- Create: `parser/tests/fixtures/epub_builder.py`
- Create: `parser/tests/conftest.py`
- Test: `parser/tests/test_epub_builder.py`

- [ ] **Step 1: 写失败测试**

`parser/tests/test_epub_builder.py`:

```python
import zipfile

from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def test_builds_a_readable_epub(tmp_path):
    path = build_epub(
        tmp_path / "minimal.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()
        assert names[0] == "mimetype"
        assert zf.read("mimetype") == b"application/epub+zip"
        assert "META-INF/container.xml" in names
        assert "content.opf" in names
        assert "toc.ncx" in names
        assert "text/ch01.xhtml" in names


def test_paragraph_text_survives_round_trip(tmp_path):
    path = build_epub(
        tmp_path / "text.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("占位正文。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        assert "占位正文。" in zf.read("text/ch01.xhtml").decode("utf-8")


def test_can_declare_encryption(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        encrypted_hrefs=("fonts/x.otf",),
        encryption_algorithm="http://www.idpf.org/2008/embedding",
    )
    with zipfile.ZipFile(path) as zf:
        assert "META-INF/encryption.xml" in zf.namelist()


def test_generated_epub_is_byte_identical_across_runs(tmp_path):
    """夹具本身必须确定：否则 sourceSha256 每次都变，Task 14 的 golden 无法提交。"""
    import hashlib

    def build(name):
        return build_epub(
            tmp_path / name,
            docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
            nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        ).read_bytes()

    assert hashlib.sha256(build("a.epub")).digest() == hashlib.sha256(build("b.epub")).digest()


def test_spine_order_follows_the_docs_list_not_the_href_alphabet(tmp_path):
    path = build_epub(
        tmp_path / "order.epub",
        docs=[
            FixtureDoc(href="text/b.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
        ],
        nav_points=[NavPoint(label="B", target="text/b.xhtml")],
    )
    with zipfile.ZipFile(path) as zf:
        opf = zf.read("content.opf").decode("utf-8")
        assert opf.index('idref="d0"') < opf.index('idref="d1"')
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_epub_builder.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'tests.fixtures'`。

- [ ] **Step 3: 让 tests 成为可导入包**

```bash
mkdir -p parser/tests/fixtures
touch parser/tests/__init__.py parser/tests/fixtures/__init__.py
```

`parser/tests/conftest.py`:

```python
"""让 `tests.fixtures` 可导入，并提供公共夹具。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
```

- [ ] **Step 4: 实现 `epub_builder.py`**

```python
"""程序化构造最小 EPUB，用于解析器测试。

刻意不依赖任何 EPUB 库：夹具必须完全可预测，且与被测代码不共享实现。
"""

from __future__ import annotations

import zipfile
from dataclasses import dataclass, field
from pathlib import Path

CONTAINER_XML = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""


@dataclass(frozen=True)
class FixtureDoc:
    """一个 spine 文档。"""

    href: str
    paragraphs: tuple[str, ...]
    title: str | None = None
    linear: bool = True
    #: 额外插入的原始 HTML，用于测试非段落 block
    raw_html: str = ""


@dataclass(frozen=True)
class NavPoint:
    """一个 NCX navPoint。target 可带 fragment，例如 `text/ch01.xhtml#s2`。"""

    label: str
    target: str
    children: tuple["NavPoint", ...] = field(default_factory=tuple)


def _doc_xhtml(doc: FixtureDoc) -> str:
    title = doc.title or ""
    heading = f"<h1>{title}</h1>" if title else ""
    body = "".join(f"<p>{text}</p>" for text in doc.paragraphs)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml"><head>'
        f"<title>{title}</title></head><body>{heading}{body}{doc.raw_html}</body></html>"
    )


def _content_opf(docs: tuple[FixtureDoc, ...], title: str, author: str, language: str) -> str:
    manifest = "".join(
        f'<item id="d{index}" href="{doc.href}" media-type="application/xhtml+xml"/>'
        for index, doc in enumerate(docs)
    )
    spine = "".join(
        f'<itemref idref="d{index}"{"" if doc.linear else ' linear="no"'}/>'
        for index, doc in enumerate(docs)
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{title}</dc:title><dc:creator>{author}</dc:creator>"
        f"<dc:language>{language}</dc:language>"
        '<dc:identifier id="bookid">urn:uuid:fixture</dc:identifier>'
        "</metadata>"
        "<manifest>"
        f'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>{manifest}'
        "</manifest>"
        f'<spine toc="ncx">{spine}</spine>'
        "</package>"
    )


def _nav_points_xml(points: tuple[NavPoint, ...], counter: list[int]) -> str:
    chunks = []
    for point in points:
        counter[0] += 1
        index = counter[0]
        nested = _nav_points_xml(point.children, counter)
        chunks.append(
            f'<navPoint id="np{index}" playOrder="{index}">'
            f"<navLabel><text>{point.label}</text></navLabel>"
            f'<content src="{point.target}"/>{nested}</navPoint>'
        )
    return "".join(chunks)


def _toc_ncx(points: tuple[NavPoint, ...], title: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
        '<head><meta name="dtb:uid" content="urn:uuid:fixture"/></head>'
        f"<docTitle><text>{title}</text></docTitle>"
        f"<navMap>{_nav_points_xml(points, [0])}</navMap>"
        "</ncx>"
    )


def _encryption_xml(hrefs: tuple[str, ...], algorithm: str) -> str:
    entries = "".join(
        "<EncryptedData>"
        f'<EncryptionMethod Algorithm="{algorithm}"/>'
        f'<CipherData><CipherReference URI="{href}"/></CipherData>'
        "</EncryptedData>"
        for href in hrefs
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" '
        'xmlns:enc="http://www.w3.org/2001/04/xmlenc#">'
        f"{entries}</encryption>"
    )


#: 固定时间戳。zipfile 默认写当前时间，会让同一份夹具每次生成不同 SHA-256，
#: 进而让 Task 14 提交的 golden manifest 每次都变。
FIXED_ZIP_DATE = (1980, 1, 1, 0, 0, 0)


def _write(zf: zipfile.ZipFile, name: str, data: str, *, compress: int = zipfile.ZIP_DEFLATED) -> None:
    """写入一个逐字节确定的 zip 条目：固定时间、固定权限、固定压缩方式。"""
    info = zipfile.ZipInfo(name, date_time=FIXED_ZIP_DATE)
    info.compress_type = compress
    info.external_attr = 0o644 << 16
    info.create_system = 3  # Unix，避免随平台变化
    zf.writestr(info, data)


def build_epub(
    path: Path,
    *,
    docs: list[FixtureDoc],
    nav_points: list[NavPoint],
    title: str = "Fixture Book",
    author: str = "Fixture Author",
    language: str = "zh-CN",
    encrypted_hrefs: tuple[str, ...] = (),
    encryption_algorithm: str = "http://www.idpf.org/2008/embedding",
    extra_files: dict[str, str] | None = None,
) -> Path:
    """写出一个最小但合法的 EPUB，返回路径。"""
    docs_tuple = tuple(docs)
    points_tuple = tuple(nav_points)
    path.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        # mimetype 必须是第一个条目且不压缩
        _write(zf, "mimetype", "application/epub+zip", compress=zipfile.ZIP_STORED)
        _write(zf, "META-INF/container.xml", CONTAINER_XML)
        _write(zf, "content.opf", _content_opf(docs_tuple, title, author, language))
        _write(zf, "toc.ncx", _toc_ncx(points_tuple, title))
        for doc in docs_tuple:
            _write(zf, doc.href, _doc_xhtml(doc))
        if encrypted_hrefs:
            _write(zf, "META-INF/encryption.xml", _encryption_xml(encrypted_hrefs, encryption_algorithm))
        for name, contents in (extra_files or {}).items():
            _write(zf, name, contents)
    return path
```

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_epub_builder.py -v`
Expected: 4 passed。

- [ ] **Step 6: 提交**

```bash
git add parser/tests/
git commit -m "test(parser): add programmatic epub fixture builder"
```

---

## Task 3：ParserConfig、Parser fingerprint 与 canonical 序列化

**Files:**
- Create: `parser/books_to_kg/config.py`
- Create: `parser/books_to_kg/canonical.py`
- Test: `parser/tests/test_config.py`
- Test: `parser/tests/test_canonical.py`

- [ ] **Step 1: 写失败测试**

`parser/tests/test_canonical.py`:

```python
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
```

`parser/tests/test_config.py`:

```python
from dataclasses import replace

from books_to_kg.config import DEFAULT_PARSER_CONFIG, parser_fingerprint


def test_fingerprint_is_deterministic():
    assert parser_fingerprint(DEFAULT_PARSER_CONFIG) == parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_fingerprint_shape():
    assert parser_fingerprint(DEFAULT_PARSER_CONFIG).startswith("parser_")
    assert len(parser_fingerprint(DEFAULT_PARSER_CONFIG)) == len("parser_") + 12


def test_threshold_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, min_paragraph_count=DEFAULT_PARSER_CONFIG.min_paragraph_count + 1)
    assert parser_fingerprint(changed) != parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_backend_change_changes_fingerprint():
    changed = replace(DEFAULT_PARSER_CONFIG, extraction_backend="other")
    assert parser_fingerprint(changed) != parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_parser_fingerprint_pins_the_full_python_patch_version():
    """Parser 依赖 html.parser / ElementTree / zipfile，补丁版本可能改变解析行为。"""
    import sys

    from books_to_kg.config import fingerprint_payload

    expected = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    assert fingerprint_payload(DEFAULT_PARSER_CONFIG)["pythonVersion"] == expected


def test_eligibility_thresholds_are_explicit_not_implicit():
    # 规格 §8.2：阈值必须写入 config 并进入 fingerprint，不能是运行时隐式默认
    assert DEFAULT_PARSER_CONFIG.min_paragraph_count > 0
    assert DEFAULT_PARSER_CONFIG.min_body_character_count > 0
    assert 0 < DEFAULT_PARSER_CONFIG.min_nav_coverage_ratio <= 1
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_canonical.py tests/test_config.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.canonical'`。

- [ ] **Step 3: 实现 `canonical.py`**

```python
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
```

- [ ] **Step 4: 实现 `config.py`**

```python
"""Parser 配置与 fingerprint。

规格 §8.2：覆盖率阈值、最低段落数和最低字符数必须写入 parser config 并进入
parser fingerprint，不允许是运行时隐式默认值。
"""

from __future__ import annotations

import hashlib
import sys
from dataclasses import asdict, dataclass

from books_to_kg.canonical import dumps

#: 解析器代码版本。任何影响输出的实现改动都必须递增。
PARSER_CODE_VERSION = "1.0.0"

#: anchors.json / chapters.json / paragraphs.jsonl 的结构版本。
ANCHOR_SCHEMA_VERSION = 1

#: Book Package 结构版本，写入 manifest.bookPackageSchemaVersion。
BOOK_PACKAGE_SCHEMA_VERSION = 1


@dataclass(frozen=True)
class ParserConfig:
    """全部影响输出的可调项。改任何一项都会改变 fingerprint。"""

    #: 文本规范化形式。NFC 保留原文外观；不使用 NFKC，那会改写原文。
    unicode_normalization: str = "NFC"
    #: 唯一允许的解析后端标识。规格要求同一 fingerprint 只对应一个后端。
    extraction_backend: str = "stdlib-zipfile-elementtree-htmlparser"
    #: 段落最短字符数，低于此值的 block 视为噪声不成段。
    min_paragraph_characters: int = 2
    #: 整本书最少段落数，挡住"只提取到目录或封面"。
    min_paragraph_count: int = 50
    #: 整本书最少正文字符数。
    min_body_character_count: int = 20000
    #: nav 区间必须覆盖的正文字符比例下限。
    min_nav_coverage_ratio: float = 0.6
    #: 章节最少段落数。规格要求每个规范化章节至少 1 段。
    min_chapter_paragraphs: int = 1
    #: 归档安全上限。用户提供的 EPUB 是不可信输入，即使工具在本地运行。
    max_archive_entries: int = 5000
    max_entry_uncompressed_bytes: int = 50 * 1024 * 1024
    max_total_uncompressed_bytes: int = 300 * 1024 * 1024
    max_compression_ratio: float = 200.0


DEFAULT_PARSER_CONFIG = ParserConfig()


def fingerprint_payload(config: ParserConfig) -> dict:
    """覆盖代码版本、anchor schema、规范化配置、后端与相关依赖版本。"""
    return {
        "parserCodeVersion": PARSER_CODE_VERSION,
        "anchorSchemaVersion": ANCHOR_SCHEMA_VERSION,
        "bookPackageSchemaVersion": BOOK_PACKAGE_SCHEMA_VERSION,
        "normalizationConfig": asdict(config),
        # Parser 依赖 html.parser、ElementTree 和 zipfile，补丁版本可能改变解析行为，
        # 因此取完整 patch 版本。Resolver 只用 hashing 与集合运算，那边取到 minor 即可。
        "pythonVersion": (
            f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
        ),
        "unicodedataVersion": __import__("unicodedata").unidata_version,
    }


def parser_fingerprint(config: ParserConfig) -> str:
    digest = hashlib.sha256(dumps(fingerprint_payload(config)).encode("utf-8")).hexdigest()
    return f"parser_{digest[:12]}"
```

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_canonical.py tests/test_config.py -v`
Expected: 13 passed。

- [ ] **Step 6: 提交**

```bash
git add parser/books_to_kg/canonical.py parser/books_to_kg/config.py parser/tests/test_canonical.py parser/tests/test_config.py
git commit -m "feat(parser): add canonical serialisation and parser fingerprint"
```

---

## Task 4：EPUB container、OPF 与 linear spine

**Files:**
- Create: `parser/books_to_kg/epub/__init__.py`
- Create: `parser/books_to_kg/epub/safety.py`
- Create: `parser/books_to_kg/epub/container.py`
- Test: `parser/tests/test_safety.py`
- Test: `parser/tests/test_container.py`

- [ ] **Step 0: 先建归档与 XML 安全闸门**

用户提供的 EPUB 是**不可信输入**——即使工具只在本地运行，畸形或恶意压缩包也不该让解析器
耗尽内存或磁盘。所有读取必须先过这道闸门。阈值写在 `ParserConfig` 里并进入 parser fingerprint。

`parser/tests/test_safety.py`:

```python
import zipfile
from dataclasses import replace

import pytest

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.safety import ArchiveUnsafeError, assert_archive_safe, safe_fromstring


def _zip(tmp_path, entries):
    path = tmp_path / "a.zip"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return path


def test_accepts_a_normal_archive(tmp_path):
    assert_archive_safe(_zip(tmp_path, {"a.txt": "hello"}), DEFAULT_PARSER_CONFIG)


def test_rejects_too_many_entries(tmp_path):
    config = replace(DEFAULT_PARSER_CONFIG, max_archive_entries=3)
    with pytest.raises(ArchiveUnsafeError, match="条目数"):
        assert_archive_safe(_zip(tmp_path, {f"f{i}.txt": "x" for i in range(5)}), config)


def test_rejects_an_oversized_entry(tmp_path):
    config = replace(DEFAULT_PARSER_CONFIG, max_entry_uncompressed_bytes=100)
    with pytest.raises(ArchiveUnsafeError, match="单文件"):
        assert_archive_safe(_zip(tmp_path, {"big.txt": "x" * 1000}), config)


def test_rejects_an_extreme_compression_ratio(tmp_path):
    config = replace(
        DEFAULT_PARSER_CONFIG,
        max_entry_uncompressed_bytes=10**9,
        max_total_uncompressed_bytes=10**9,
        max_compression_ratio=10.0,
    )
    with pytest.raises(ArchiveUnsafeError, match="压缩比"):
        assert_archive_safe(_zip(tmp_path, {"bomb.txt": "0" * 2_000_000}), config)


def test_rejects_traversing_member_paths(tmp_path):
    path = tmp_path / "evil.zip"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("../escaped.txt", "x")
    with pytest.raises(ArchiveUnsafeError, match="成员路径"):
        assert_archive_safe(path, DEFAULT_PARSER_CONFIG)


def test_rejects_duplicate_normalized_member_names(tmp_path):
    """重复成员会让 ZipFile.read(name) 的选择依赖归档实现，不能进入确定性解析链。"""
    path = tmp_path / "duplicate.zip"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("OPS/content.opf", "first")
        zf.writestr("OPS/./content.opf", "second")
    with pytest.raises(ArchiveUnsafeError, match="重复成员"):
        assert_archive_safe(path, DEFAULT_PARSER_CONFIG)


def test_xml_parser_rejects_doctype_and_entities():
    billion_laughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><root>&lol;</root>'
    with pytest.raises(ArchiveUnsafeError, match="DOCTYPE"):
        safe_fromstring(billion_laughs.encode("utf-8"))


def test_xml_parser_scans_past_a_long_leading_comment():
    """只扫前 4KB 的话，一段长注释就能把声明藏到扫描窗口之后。"""
    padded = (
        '<?xml version="1.0"?><!--' + "x" * 8000 + "-->"
        '<!DOCTYPE lolz [<!ENTITY lol "lol">]><root/>'
    )
    with pytest.raises(ArchiveUnsafeError, match="DOCTYPE"):
        safe_fromstring(padded.encode("utf-8"))


def test_xml_parser_accepts_ordinary_documents():
    assert safe_fromstring(b"<root><child/></root>").tag == "root"
```

Run: `uv run --directory parser pytest tests/test_safety.py -v` → FAIL，模块不存在。

实现 `parser/books_to_kg/epub/safety.py`:

```python
"""归档与 XML 安全闸门。

工具在本地运行不代表可以无条件信任压缩包结构——zip bomb、超大成员、路径穿越和
XML 实体展开都会在解析开始前耗尽资源。错误信息只说明不支持，不提供绕过方式。
"""

from __future__ import annotations

import posixpath
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from books_to_kg.config import ParserConfig

_DOCTYPE = re.compile(rb"<!DOCTYPE", re.IGNORECASE)
_ENTITY = re.compile(rb"<!ENTITY", re.IGNORECASE)


class ArchiveUnsafeError(RuntimeError):
    """输入归档或 XML 超出安全上限。"""


def assert_archive_safe(path: Path, config: ParserConfig) -> None:
    with zipfile.ZipFile(path) as zf:
        infos = zf.infolist()

        if len(infos) > config.max_archive_entries:
            raise ArchiveUnsafeError(
                f"归档条目数 {len(infos)} 超过上限 {config.max_archive_entries}"
            )

        total = 0
        seen_names: set[str] = set()
        for info in infos:
            name = info.filename
            if name.startswith("/") or posixpath.isabs(name) or ".." in name.split("/"):
                raise ArchiveUnsafeError(f"非法成员路径：{name!r}")

            normalized_name = posixpath.normpath(name)
            if normalized_name in seen_names:
                raise ArchiveUnsafeError(f"归档包含重复成员：{normalized_name}")
            seen_names.add(normalized_name)

            if info.file_size > config.max_entry_uncompressed_bytes:
                raise ArchiveUnsafeError(
                    f"单文件解压后 {info.file_size} 字节，超过上限 "
                    f"{config.max_entry_uncompressed_bytes}：{name}"
                )

            if info.compress_size > 0:
                ratio = info.file_size / info.compress_size
                if ratio > config.max_compression_ratio:
                    raise ArchiveUnsafeError(
                        f"压缩比 {ratio:.0f}:1 超过上限 "
                        f"{config.max_compression_ratio:.0f}：{name}"
                    )

            total += info.file_size

        if total > config.max_total_uncompressed_bytes:
            raise ArchiveUnsafeError(
                f"解压总大小 {total} 字节，超过上限 {config.max_total_uncompressed_bytes}"
            )


def safe_fromstring(data: bytes) -> ElementTree.Element:
    """解析 XML，拒绝 DOCTYPE 与实体声明。

    ElementTree 默认不解析外部实体，但内部实体仍可构造指数级展开。
    EPUB 的 OPF 与 NCX 都不需要 DOCTYPE，直接拒绝最简单也最稳妥。

    **扫描全部字节**，不只前若干字节——一段足够长的注释就能把声明推到任何偏移之后。
    这些文件已经受 `assert_archive_safe` 的单文件大小上限约束，全量扫描没有代价。
    """
    if _DOCTYPE.search(data) or _ENTITY.search(data):
        raise ArchiveUnsafeError("XML 含 DOCTYPE 或实体声明，不予解析")
    return ElementTree.fromstring(data)
```

Run: `uv run --directory parser pytest tests/test_safety.py -v` → 8 passed。

```bash
git add parser/books_to_kg/epub/safety.py parser/tests/test_safety.py
git commit -m "feat(parser): add archive and xml safety gate for untrusted epubs"
```

- Test: `parser/tests/test_container.py`

- [ ] **Step 1: 写失败测试**

```python
import codecs

import pytest

from books_to_kg.epub.container import EpubStructureError, read_container
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _two_doc_epub(tmp_path, **kwargs):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",), title="第一章"),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("B。",), title="第二章"),
        ],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
        **kwargs,
    )


def test_reads_metadata(tmp_path):
    container = read_container(_two_doc_epub(tmp_path, title="书名", author="作者", language="zh-CN"))
    assert container.title == "书名"
    assert container.author == "作者"
    assert container.language == "zh-CN"


def test_spine_preserves_declared_order(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert [item.href for item in container.linear_spine] == ["text/ch01.xhtml", "text/ch02.xhtml"]


def test_excludes_non_linear_items_from_linear_spine(tmp_path):
    path = build_epub(
        tmp_path / "nl.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/notes.xhtml", paragraphs=("N。",), linear=False),
        ],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    container = read_container(path)
    assert [item.href for item in container.linear_spine] == ["text/ch01.xhtml"]
    assert "text/notes.xhtml" in container.non_linear_hrefs


def test_resolves_opf_relative_hrefs(tmp_path):
    """OPF 位于子目录时，spine href 必须解析为 zip 内的完整路径。"""
    path = build_epub(
        tmp_path / "nested.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",))],
        nav_points=[NavPoint(label="第一章", target="text/ch01.xhtml")],
    )
    container = read_container(path)
    with_zip = container.read_text("text/ch01.xhtml")
    assert "A。" in with_zip


def test_reports_ncx_href(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert container.ncx_href == "toc.ncx"


def _rewritten(tmp_path, name, target, data: bytes):
    """复制一本样书，把其中一个成员换成给定字节。"""
    import zipfile

    base = _two_doc_epub(tmp_path)
    out = tmp_path / name
    with zipfile.ZipFile(base) as src, zipfile.ZipFile(out, "w") as dst:
        for member in src.namelist():
            dst.writestr(member, data if member == target else src.read(member))
    return out


def test_strict_decoding_rejects_invalid_utf8(tmp_path):
    """解码失败不能被 replace 成 U+FFFD 后继续——那会产出看似 ready 实则损坏的来源。"""
    broken = _rewritten(
        tmp_path, "broken-utf8.epub", "text/ch01.xhtml", b"<html><p>\xff\xfe</p></html>"
    )
    with pytest.raises(EpubStructureError, match="UTF-8"):
        read_container(broken).read_text("text/ch01.xhtml")


def test_utf16_content_documents_are_decoded_not_rejected(tmp_path):
    """EPUB 允许 UTF-16。只认 UTF-8 会把合法书籍误判为损坏。"""
    source = '<?xml version="1.0" encoding="UTF-16"?><html><p>正文内容。</p></html>'
    for label, encoding in (("le", "utf-16-le"), ("be", "utf-16-be")):
        bom = codecs.BOM_UTF16_LE if label == "le" else codecs.BOM_UTF16_BE
        path = _rewritten(
            tmp_path, f"utf16-{label}.epub", "text/ch01.xhtml", bom + source.encode(encoding)
        )
        assert "正文内容。" in read_container(path).read_text("text/ch01.xhtml")


def test_utf8_bom_is_stripped_not_treated_as_content(tmp_path):
    path = _rewritten(
        tmp_path,
        "bom.epub",
        "text/ch01.xhtml",
        codecs.BOM_UTF8 + b"<html><p>\xe6\xad\xa3\xe6\x96\x87</p></html>",
    )
    assert read_container(path).read_text("text/ch01.xhtml").startswith("<html>")


def test_an_encoding_epub_does_not_allow_is_rejected_rather_than_guessed(tmp_path):
    """猜编码会产出乱码正文，只是更难发现。宁可让这本书解析失败。"""
    path = _rewritten(
        tmp_path,
        "gbk.epub",
        "text/ch01.xhtml",
        '<?xml version="1.0" encoding="GBK"?><html><p>正文</p></html>'.encode("gbk"),
    )
    with pytest.raises(EpubStructureError, match="gbk"):
        read_container(path).read_text("text/ch01.xhtml")


def test_container_xml_is_parsed_as_xml_not_scraped_with_a_regex(tmp_path):
    """注释里的 full-path 不是 rootfile 声明。正则会当真，XML 解析不会。"""
    decoyed = _rewritten(
        tmp_path,
        "decoy.epub",
        "META-INF/container.xml",
        (
            '<?xml version="1.0"?>'
            '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            "<!-- full-path=\"does-not-exist.opf\" -->"
            '<rootfiles><rootfile full-path="content.opf" '
            'media-type="application/oebps-package+xml"/></rootfiles>'
            "</container>"
        ).encode("utf-8"),
    )
    assert read_container(decoyed).opf_href == "content.opf"


def test_manifest_media_types_are_exposed_for_encryption_classification(tmp_path):
    container = read_container(_two_doc_epub(tmp_path))
    assert container.manifest_media_types["text/ch01.xhtml"] == "application/xhtml+xml"


def test_raises_on_missing_opf(tmp_path):
    broken = tmp_path / "broken.epub"
    import zipfile

    with zipfile.ZipFile(broken, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip")
    with pytest.raises(EpubStructureError):
        read_container(broken)
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_container.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub'`。

- [ ] **Step 3: 实现 `epub/container.py`**

```python
"""EPUB 容器读取：container.xml → OPF → manifest → linear spine。

只用标准库，保证同一 fingerprint 对应同一解析后端。
"""

from __future__ import annotations

import codecs
import posixpath
import re
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from xml.etree import ElementTree

from books_to_kg.config import DEFAULT_PARSER_CONFIG, ParserConfig
from books_to_kg.epub.safety import assert_archive_safe, safe_fromstring

OPF_NS = "{http://www.idpf.org/2007/opf}"
DC_NS = "{http://purl.org/dc/elements/1.1/}"
CONTAINER_NS = "{urn:oasis:names:tc:opendocument:xmlns:container}"


class EpubStructureError(RuntimeError):
    """EPUB 结构无法解析，且不是受保护内容导致的。"""


#: EPUB 3 §3.2：XML 与内容文档只允许 UTF-8 或 UTF-16。
_ALLOWED_XML_ENCODINGS = frozenset({"utf-8", "utf8", "utf-16", "utf-16le", "utf-16be", "utf16"})
_XML_DECLARED_ENCODING = re.compile(rb"""^<\?xml[^>]*?encoding=["']([\w.\-]+)["']""")


def decode_xml(data: bytes, href: str) -> str:
    """按 BOM 与 XML 声明解码，只接受 EPUB 允许的 UTF-8 与 UTF-16。

    不用 `errors="replace"`：把解码失败悄悄变成 `�` 再继续，最终产出的是一份看似
    `ready` 实则损坏的来源。宁可让这本书解析失败。
    也不猜测其他编码——猜错同样产出乱码正文，只是更难发现。
    """
    if data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        raise EpubStructureError(f"{href} 使用 UTF-32，EPUB 只允许 UTF-8 与 UTF-16")
    if data.startswith(codecs.BOM_UTF8):
        encoding = "utf-8-sig"
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        encoding = "utf-16"  # 字节序由 BOM 决定
    else:
        declared = _XML_DECLARED_ENCODING.match(data)
        encoding = declared.group(1).decode("ascii").lower() if declared else "utf-8"
        if encoding not in _ALLOWED_XML_ENCODINGS:
            raise EpubStructureError(
                f"{href} 声明了 EPUB 不允许的编码 {encoding}；只支持 UTF-8 与 UTF-16"
            )
    try:
        return data.decode(encoding)
    except UnicodeDecodeError as error:
        raise EpubStructureError(
            f"{href} 不是合法 {encoding.upper()}，无法可信地提取正文：{error}"
        ) from error


@dataclass(frozen=True)
class SpineItem:
    """linear spine 中的一个文档。`href` 是 zip 内完整路径。"""

    idref: str
    href: str
    media_type: str
    order: int


@dataclass
class EpubContainer:
    path: Path
    opf_href: str
    title: str
    author: str
    language: str
    ncx_href: str | None
    nav_href: str | None
    linear_spine: tuple[SpineItem, ...]
    non_linear_hrefs: tuple[str, ...]
    all_names: tuple[str, ...]
    #: manifest 声明的资源 href → media type。加密分类靠它确认目标"确实是字体"。
    manifest_media_types: Mapping[str, str]

    def read_bytes(self, href: str) -> bytes:
        with zipfile.ZipFile(self.path) as zf:
            return zf.read(href)

    def read_text(self, href: str) -> str:
        return decode_xml(self.read_bytes(href), href)


def _find_opf_href(zf: zipfile.ZipFile) -> str:
    """container.xml 走与其他 XML 相同的安全解析入口。

    正则会把注释里的 `full-path` 当真，也绕过了刚建立的 DOCTYPE 实体防护。
    读不出时退回扫描 zip 内的 `.opf`——那一步不解析任何不可信 XML。
    """
    try:
        root: ElementTree.Element | None = safe_fromstring(zf.read("META-INF/container.xml"))
    except (KeyError, ElementTree.ParseError):
        root = None

    if root is not None:
        # 少数书籍省略 container 命名空间，两种写法都认
        for tag in (f"{CONTAINER_NS}rootfile", "rootfile"):
            for rootfile in root.iter(tag):
                full_path = (rootfile.get("full-path") or "").strip()
                if full_path.endswith(".opf"):
                    return full_path

    candidates = sorted(name for name in zf.namelist() if name.endswith(".opf"))
    if not candidates:
        raise EpubStructureError("EPUB 中找不到 OPF package document")
    return candidates[0]


def _text_of(root: ElementTree.Element, tag: str, default: str) -> str:
    node = root.find(f".//{DC_NS}{tag}")
    if node is None or node.text is None or not node.text.strip():
        return default
    return node.text.strip()


def read_container(path: Path, config: ParserConfig = DEFAULT_PARSER_CONFIG) -> EpubContainer:
    # 任何读取之前先过安全闸门
    assert_archive_safe(path, config)

    with zipfile.ZipFile(path) as zf:
        names = tuple(zf.namelist())
        opf_href = _find_opf_href(zf)
        opf_dir = posixpath.dirname(opf_href)
        root = safe_fromstring(zf.read(opf_href))

        manifest: dict[str, tuple[str, str]] = {}
        nav_href: str | None = None
        for item in root.iter(f"{OPF_NS}item"):
            item_id = item.get("id")
            href = item.get("href")
            if item_id is None or href is None:
                continue
            resolved = posixpath.normpath(posixpath.join(opf_dir, href)) if opf_dir else href
            manifest[item_id] = (resolved, item.get("media-type", ""))
            # EPUB3 navigation document 由 properties="nav" 标记
            if "nav" in (item.get("properties") or "").split():
                nav_href = resolved

        spine_node = root.find(f".//{OPF_NS}spine")
        if spine_node is None:
            raise EpubStructureError("OPF 缺少 spine")

        linear: list[SpineItem] = []
        non_linear: list[str] = []
        for itemref in spine_node.iter(f"{OPF_NS}itemref"):
            idref = itemref.get("idref")
            if idref is None or idref not in manifest:
                continue
            href, media_type = manifest[idref]
            if itemref.get("linear", "yes").lower() == "no":
                non_linear.append(href)
                continue
            linear.append(SpineItem(idref=idref, href=href, media_type=media_type, order=len(linear) + 1))

        ncx_id = spine_node.get("toc")
        ncx_href = manifest[ncx_id][0] if ncx_id and ncx_id in manifest else None

        return EpubContainer(
            path=path,
            opf_href=opf_href,
            title=_text_of(root, "title", "未命名"),
            author=_text_of(root, "creator", "未知作者"),
            language=_text_of(root, "language", "und"),
            ncx_href=ncx_href,
            nav_href=nav_href,
            linear_spine=tuple(linear),
            non_linear_hrefs=tuple(non_linear),
            all_names=names,
            manifest_media_types=MappingProxyType(
                {href: media_type for href, media_type in manifest.values()}
            ),
        )
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_container.py -v`
Expected: 12 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/epub/ parser/tests/test_container.py
git commit -m "feat(parser): read epub container, opf metadata and linear spine"
```

---

## Task 5：加密分类

规格 §8.2：不能仅凭 `META-INF/encryption.xml` 存在就判定受保护——标准 IDPF/Adobe 字体混淆也用该文件。

**Files:**
- Create: `parser/books_to_kg/epub/encryption.py`
- Test: `parser/tests/test_encryption.py`

- [ ] **Step 1: 写失败测试**

```python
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
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_encryption.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub.encryption'`。

- [ ] **Step 3: 实现 `epub/encryption.py`**

```python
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
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_encryption.py -v`
Expected: 10 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/epub/encryption.py parser/tests/test_encryption.py
git commit -m "feat(parser): classify font obfuscation apart from protected content"
```

---

## Task 6：NCX / nav target 提取

**Files:**
- Create: `parser/books_to_kg/epub/nav.py`
- Test: `parser/tests/test_nav.py`

- [ ] **Step 1: 写失败测试**

```python
from books_to_kg.epub.container import read_container
from books_to_kg.epub.nav import read_nav_targets
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _epub(tmp_path, nav_points):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("B。",)),
        ],
        nav_points=nav_points,
    )


def test_extracts_labels_hrefs_and_order(tmp_path):
    path = _epub(
        tmp_path,
        [NavPoint(label="第一章", target="text/ch01.xhtml"), NavPoint(label="第二章", target="text/ch02.xhtml")],
    )
    targets, source = read_nav_targets(read_container(path))
    assert [t.label for t in targets] == ["第一章", "第二章"]
    assert [t.href for t in targets] == ["text/ch01.xhtml", "text/ch02.xhtml"]
    assert [t.play_order for t in targets] == [1, 2]


def test_flattens_nesting_and_records_depth(tmp_path):
    path = _epub(
        tmp_path,
        [
            NavPoint(
                label="第一部分",
                target="text/ch01.xhtml",
                children=(NavPoint(label="第一节", target="text/ch01.xhtml#s1"),),
            )
        ],
    )
    targets, source = read_nav_targets(read_container(path))
    assert [t.label for t in targets] == ["第一部分", "第一节"]
    assert [t.depth for t in targets] == [0, 1]


def test_splits_fragment_from_href(tmp_path):
    path = _epub(tmp_path, [NavPoint(label="小节", target="text/ch01.xhtml#s2")])
    target = read_nav_targets(read_container(path))[0][0]
    assert target.href == "text/ch01.xhtml"
    assert target.fragment == "s2"


def test_marks_targets_pointing_outside_the_spine(tmp_path):
    path = _epub(tmp_path, [NavPoint(label="幽灵", target="text/missing.xhtml")])
    target = read_nav_targets(read_container(path))[0][0]
    assert target.resolvable is False


def test_falls_back_to_the_epub3_navigation_document(tmp_path):
    """没有 NCX 的 EPUB3 书籍不应被一律判为无目录。"""
    import zipfile

    nav_xhtml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<html xmlns="http://www.w3.org/1999/xhtml" '
        'xmlns:epub="http://www.idpf.org/2007/ops"><body>'
        '<nav epub:type="toc"><ol>'
        '<li><a href="text/ch01.xhtml">第一章</a>'
        '<ol><li><a href="text/ch01.xhtml#s1">第一节</a></li></ol></li>'
        '<li><a href="text/ch02.xhtml">第二章</a></li>'
        "</ol></nav></body></html>"
    )
    base = _epub(tmp_path, [NavPoint(label="第一章", target="text/ch01.xhtml")])
    rebuilt = tmp_path / "epub3.epub"
    with zipfile.ZipFile(base) as src, zipfile.ZipFile(rebuilt, "w") as dst:
        for name in src.namelist():
            if name == "toc.ncx":
                continue
            data = src.read(name)
            if name == "content.opf":
                data = data.replace(
                    b'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                    b'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" '
                    b'properties="nav"/>',
                )
            dst.writestr(name, data)
        dst.writestr("nav.xhtml", nav_xhtml)

    targets, source = read_nav_targets(read_container(rebuilt))
    assert source == "nav"
    assert [t.label for t in targets] == ["第一章", "第一节", "第二章"]
    assert [t.depth for t in targets] == [0, 1, 0]
    assert targets[1].fragment == "s1"


def test_returns_empty_when_no_ncx_and_no_nav(tmp_path):
    import zipfile

    path = _epub(tmp_path, [NavPoint(label="第一章", target="text/ch01.xhtml")])
    stripped = tmp_path / "no-ncx.epub"
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(stripped, "w") as dst:
        for name in src.namelist():
            if name != "toc.ncx":
                dst.writestr(name, src.read(name))
    targets, source = read_nav_targets(read_container(stripped))
    assert targets == ()
    assert source == "none"
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_nav.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub.nav'`。

- [ ] **Step 3: 实现 `epub/nav.py`**

```python
"""NCX navMap 提取。

只做"读出目录声明了什么"，不判断哪个 target 是章节——那是 Task 8 的归一化职责。
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from xml.etree import ElementTree

from books_to_kg.epub.container import EpubContainer
from books_to_kg.epub.safety import safe_fromstring

NCX_NS = "{http://www.daisy.org/z3986/2005/ncx/}"
XHTML_NS = "{http://www.w3.org/1999/xhtml}"
EPUB_NS = "{http://www.idpf.org/2007/ops}"


@dataclass(frozen=True)
class NavTarget:
    label: str
    href: str
    fragment: str | None
    depth: int
    play_order: int
    #: href 是否指向 linear spine 中真实存在的文档
    resolvable: bool


def _walk(node: ElementTree.Element, depth: int, counter: list[int], out: list[tuple]) -> None:
    for point in node.findall(f"{NCX_NS}navPoint"):
        label_node = point.find(f"{NCX_NS}navLabel/{NCX_NS}text")
        content = point.find(f"{NCX_NS}content")
        label = (label_node.text or "").strip() if label_node is not None else ""
        src = content.get("src", "") if content is not None else ""
        counter[0] += 1
        out.append((label, src, depth, counter[0]))
        _walk(point, depth + 1, counter, out)


def _walk_nav_ol(node, depth: int, counter: list[int], out: list[tuple]) -> None:
    """遍历 EPUB3 navigation document 的嵌套 <ol><li><a>。"""
    for item in node.findall(f"{XHTML_NS}li"):
        anchor = item.find(f"{XHTML_NS}a")
        if anchor is not None:
            counter[0] += 1
            label = "".join(anchor.itertext()).strip()
            out.append((label, anchor.get("href", ""), depth, counter[0]))
        for nested in item.findall(f"{XHTML_NS}ol"):
            _walk_nav_ol(nested, depth + 1, counter, out)


def _read_ncx(container: EpubContainer) -> list[tuple] | None:
    if container.ncx_href is None or container.ncx_href not in container.all_names:
        return None
    root = safe_fromstring(container.read_bytes(container.ncx_href))
    nav_map = root.find(f"{NCX_NS}navMap")
    if nav_map is None:
        return None
    raw: list[tuple] = []
    _walk(nav_map, 0, [0], raw)
    return raw


def _read_epub3_nav(container: EpubContainer) -> list[tuple] | None:
    """EPUB3 navigation document 回退。没有 NCX 的 EPUB3 书籍走这条路。"""
    if container.nav_href is None or container.nav_href not in container.all_names:
        return None
    root = safe_fromstring(container.read_bytes(container.nav_href))
    toc = None
    for nav in root.iter(f"{XHTML_NS}nav"):
        if nav.get(f"{EPUB_NS}type") == "toc":
            toc = nav
            break
    if toc is None:
        return None
    lists = toc.findall(f"{XHTML_NS}ol")
    if not lists:
        return None
    raw: list[tuple] = []
    counter = [0]
    for ordered in lists:
        _walk_nav_ol(ordered, 0, counter, raw)
    return raw


def read_nav_targets(container: EpubContainer) -> tuple[tuple[NavTarget, ...], str]:
    """返回 (目录条目, 来源)。来源为 `ncx` | `nav` | `none`。

    优先 NCX——两本样书都带 NCX，且它的层级语义最明确。没有 NCX 时回退到 EPUB3
    navigation document，避免把纯 EPUB3 书籍一律判为不合格。
    """
    raw = _read_ncx(container)
    source = "ncx"
    base_href = container.ncx_href
    if raw is None:
        raw = _read_epub3_nav(container)
        source = "nav"
        base_href = container.nav_href
    if raw is None:
        return (), "none"

    base_dir = posixpath.dirname(base_href or "")
    spine_hrefs = {item.href for item in container.linear_spine}

    targets: list[NavTarget] = []
    for label, src, depth, play_order in raw:
        if not src:
            continue
        href, _, fragment = src.partition("#")
        resolved = posixpath.normpath(posixpath.join(base_dir, href)) if base_dir else href
        targets.append(
            NavTarget(
                label=label,
                href=resolved,
                fragment=fragment or None,
                depth=depth,
                play_order=play_order,
                resolvable=resolved in spine_hrefs,
            )
        )
    return tuple(targets), source
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_nav.py -v`
Expected: 6 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/epub/nav.py parser/tests/test_nav.py
git commit -m "feat(parser): extract ncx navigation targets"
```

---

## Task 7：nav target → spine 区间映射与未编目处理

规格 §8.2：所有 linear spine document 都必须被解析、明确排除或归入「未编目」，不能因没有直接 nav target 而丢弃。Calibre 拆分产生的连续 spine documents 可以归入同一 nav-derived interval。

**Files:**
- Create: `parser/books_to_kg/epub/intervals.py`
- Test: `parser/tests/test_intervals.py`

- [ ] **Step 1: 写失败测试**

```python
from books_to_kg.epub.container import read_container
from books_to_kg.epub.intervals import build_intervals
from books_to_kg.epub.nav import read_nav_targets
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _intervals(tmp_path, docs, nav_points):
    path = build_epub(tmp_path / "b.epub", docs=docs, nav_points=nav_points)
    container = read_container(path)
    return build_intervals(container, read_nav_targets(container))


def test_each_target_owns_documents_until_the_next_target(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/b.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/c.xhtml", paragraphs=("C。",)),
        ],
        [NavPoint(label="一", target="text/a.xhtml"), NavPoint(label="三", target="text/c.xhtml")],
    )
    assert [interval.label for interval in intervals] == ["一", "三"]
    assert intervals[0].hrefs == ("text/a.xhtml", "text/b.xhtml")
    assert intervals[1].hrefs == ("text/c.xhtml",)


def test_calibre_split_documents_join_the_same_interval(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/part0004.xhtml", paragraphs=("A。",)),
            FixtureDoc(href="text/part0004_split_000.xhtml", paragraphs=("B。",)),
            FixtureDoc(href="text/part0005.xhtml", paragraphs=("C。",)),
        ],
        [NavPoint(label="四", target="text/part0004.xhtml"), NavPoint(label="五", target="text/part0005.xhtml")],
    )
    assert intervals[0].hrefs == ("text/part0004.xhtml", "text/part0004_split_000.xhtml")


def test_documents_before_the_first_target_become_uncatalogued(tmp_path):
    intervals = _intervals(
        tmp_path,
        [
            FixtureDoc(href="text/cover.xhtml", paragraphs=("封面。",)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("A。",)),
        ],
        [NavPoint(label="一", target="text/a.xhtml")],
    )
    assert intervals[0].uncatalogued is True
    assert intervals[0].hrefs == ("text/cover.xhtml",)
    assert intervals[1].uncatalogued is False


def test_unresolvable_targets_do_not_create_intervals(tmp_path):
    intervals = _intervals(
        tmp_path,
        [FixtureDoc(href="text/a.xhtml", paragraphs=("A。",))],
        [NavPoint(label="幽灵", target="text/missing.xhtml"), NavPoint(label="一", target="text/a.xhtml")],
    )
    assert [interval.label for interval in intervals] == ["一"]


def test_every_linear_document_lands_in_exactly_one_interval(tmp_path):
    docs = [FixtureDoc(href=f"text/d{index}.xhtml", paragraphs=(f"{index}。",)) for index in range(6)]
    intervals = _intervals(
        tmp_path, docs, [NavPoint(label="二", target="text/d2.xhtml"), NavPoint(label="四", target="text/d4.xhtml")]
    )
    covered = [href for interval in intervals for href in interval.hrefs]
    assert sorted(covered) == sorted(doc.href for doc in docs)
    assert len(covered) == len(set(covered))


def test_repeated_targets_on_one_document_collapse_to_one_interval(tmp_path):
    """同一文档上的多个 fragment target 不应产生重复区间。"""
    intervals = _intervals(
        tmp_path,
        [FixtureDoc(href="text/a.xhtml", paragraphs=("A。", "B。"))],
        [NavPoint(label="一", target="text/a.xhtml"), NavPoint(label="一之二", target="text/a.xhtml#s2")],
    )
    assert len(intervals) == 1
    assert intervals[0].label == "一"
    assert intervals[0].secondary_labels == ("一之二",)
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_intervals.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub.intervals'`。

- [ ] **Step 3: 实现 `epub/intervals.py`**

```python
"""把 nav target 按 spine 顺序展开成内容区间。

规则（规格 §8.2）：
- 每个可解析 target 从它指向的文档开始，直到下一个 target 指向的文档为止；
- 第一个 target 之前的文档归入"未编目"区间，不丢弃；
- 同一文档上的多个 target（典型是 fragment 小节）合并为一个区间；
- Calibre split 产生的连续文档没有自己的 target，自然落进前一个区间。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.epub.container import EpubContainer
from books_to_kg.epub.nav import NavTarget


@dataclass(frozen=True)
class ContentInterval:
    label: str
    hrefs: tuple[str, ...]
    depth: int
    play_order: int
    uncatalogued: bool
    #: 落在同一起始文档上的后续 target 标签，保留供章节归一化参考
    secondary_labels: tuple[str, ...] = ()


def build_intervals(
    container: EpubContainer, targets: tuple[NavTarget, ...]
) -> tuple[ContentInterval, ...]:
    spine = [item.href for item in container.linear_spine]
    position_of = {href: index for index, href in enumerate(spine)}

    # 每个起始文档只保留第一个 target，其余作为 secondary label
    starts: dict[int, NavTarget] = {}
    secondary: dict[int, list[str]] = {}
    for target in targets:
        if not target.resolvable:
            continue
        index = position_of[target.href]
        if index in starts:
            secondary.setdefault(index, []).append(target.label)
        else:
            starts[index] = target

    intervals: list[ContentInterval] = []
    ordered_starts = sorted(starts)

    if not ordered_starts:
        if spine:
            intervals.append(
                ContentInterval("未编目", tuple(spine), depth=0, play_order=1, uncatalogued=True)
            )
        return tuple(intervals)

    if ordered_starts[0] > 0:
        intervals.append(
            ContentInterval(
                "未编目", tuple(spine[: ordered_starts[0]]), depth=0, play_order=0, uncatalogued=True
            )
        )

    for position, start in enumerate(ordered_starts):
        end = ordered_starts[position + 1] if position + 1 < len(ordered_starts) else len(spine)
        target = starts[start]
        intervals.append(
            ContentInterval(
                label=target.label,
                hrefs=tuple(spine[start:end]),
                depth=target.depth,
                play_order=target.play_order,
                uncatalogued=False,
                secondary_labels=tuple(secondary.get(start, ())),
            )
        )
    return tuple(intervals)
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_intervals.py -v`
Expected: 6 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/epub/intervals.py parser/tests/test_intervals.py
git commit -m "feat(parser): map nav targets to spine intervals with uncatalogued fallback"
```

---

## Task 8：章节归一化与分类

规格 §8.2：NCX/nav 中的书名页、版权页、目录、部分、章节、小节和案例必须分类，不把每个 navPoint 直接视为章节。

> **`chapterKey` 合同：`"ch" + order`，至少两位补零，Schema 为 `^ch[0-9]{2,}$`。**
>
> 它是**按当前章节归一化顺序确定性生成的导航键**——不是跨 Parser 版本稳定的内容身份，
> 也不是显示顺序本身（显示顺序由 `order` 表示，段落身份只由 `anchorId` 承担）。
>
> 章节归一化规则变化时 `chapterKey` 允许改变，旧章节路径由 `localSourceFingerprint`
> 阻止被误用；anchor lock 通过 `anchorId` 迁移，不依赖 `chapterKey`。不用中文标题 slug：
> 需要音译依赖且无法保证唯一。固定形态还收窄了注入面——`chapterKey` 会被拼进
> `local-sources/books/<bookKey>/chapters/<chapterKey>.json`。
>
> 已落地：`chapterKeySchema` 在 `packages/schema/src/primitives.ts` 统一定义，
> Book Package、SourceSpan、local-source 与 Skill reference 全部引用它；规格 §8.2 的
> `anchors.json` 示例已从 `deadlock-strategies` 改为 `ch07`。

**Files:**
- Create: `parser/books_to_kg/epub/chapters.py`
- Test: `parser/tests/test_chapters.py`

- [ ] **Step 1: 写失败测试**

```python
import pytest

from books_to_kg.epub.chapters import IntervalKind, classify_interval, normalize_chapters
from books_to_kg.epub.intervals import ContentInterval


def _interval(label, hrefs=("text/a.xhtml",), depth=0, play_order=1, uncatalogued=False):
    return ContentInterval(
        label=label, hrefs=tuple(hrefs), depth=depth, play_order=play_order, uncatalogued=uncatalogued
    )


@pytest.mark.parametrize(
    "label",
    ["书名页", "版权页", "版权信息", "内容简介", "目录", "前言", "序", "致谢", "作者简介"],
)
def test_front_matter_labels_are_classified_as_front_matter(label):
    assert classify_interval(_interval(label)) is IntervalKind.FRONT_MATTER


@pytest.mark.parametrize("label", ["第1部分 巧用谈判策略", "第一部分 架构之力", "Part II"])
def test_part_labels_are_containers(label):
    assert classify_interval(_interval(label)) is IntervalKind.CONTAINER


@pytest.mark.parametrize(
    "label", ["第一章 架构之力", "第1章 开局", "第10节 遇到僵局时怎么办", "Chapter 3"]
)
def test_numbered_chapter_labels_are_classified_as_chapter(label):
    assert classify_interval(_interval(label)) is IntervalKind.CHAPTER


@pytest.mark.parametrize("depth", [0, 1, 2, 3])
def test_numbered_chapters_win_over_depth_at_any_level(depth):
    """《优势谈判》的 33 个「第 X 节」全在 depth 2；先按深度判定会把它们整体吞掉。"""
    assert classify_interval(_interval("第10节 遇到僵局时怎么办", depth=depth)) is IntervalKind.CHAPTER


def test_引言_counts_as_chapter_not_front_matter():
    # 引言通常有实质正文，与"目录""版权页"不同
    assert classify_interval(_interval("引言 何谓优势谈判？")) is IntervalKind.CHAPTER


def test_unnumbered_top_level_label_is_a_chapter():
    assert classify_interval(_interval("开局谈判策略")) is IntervalKind.CHAPTER


def test_unnumbered_mid_level_label_with_deeper_children_is_a_container():
    """「开局谈判策略」下面挂着「第1节…第6节」，它自己不是章节。"""
    assert (
        classify_interval(_interval("开局谈判策略", depth=1), has_deeper_follower=True)
        is IntervalKind.CONTAINER
    )


def test_unnumbered_mid_level_label_without_children_is_a_chapter():
    assert (
        classify_interval(_interval("某个小节", depth=1), has_deeper_follower=False)
        is IntervalKind.CHAPTER
    )


def test_unnumbered_label_deeper_than_the_open_chapter_is_a_section():
    """「第一章 架构之力」下的案例标题应并入该章，而不是各自成章。"""
    assert (
        classify_interval(
            _interval("美国国家橄榄球联盟中的谈判", depth=2),
            has_deeper_follower=False,
            open_chapter_depth=1,
        )
        is IntervalKind.SECTION
    )


def test_real_book_shape_produces_one_chapter_per_numbered_section():
    """还原《优势谈判》的真实层级：部分 → 无编号容器 → 编号章节。"""
    result = normalize_chapters(
        (
            _interval("第1部分 巧用谈判策略", hrefs=("text/p1.xhtml",), depth=0, play_order=1),
            _interval("开局谈判策略", hrefs=("text/s1.xhtml",), depth=1, play_order=2),
            _interval("第1节 狮子大开口", hrefs=("text/c1.xhtml",), depth=2, play_order=3),
            _interval("第2节 永远不要接受首次报价", hrefs=("text/c2.xhtml",), depth=2, play_order=4),
            _interval("中场谈判策略", hrefs=("text/s2.xhtml",), depth=1, play_order=5),
            _interval("第10节 遇到僵局时怎么办", hrefs=("text/c10.xhtml",), depth=2, play_order=6),
        )
    )
    assert [c.title for c in result.chapters] == [
        "第1节 狮子大开口",
        "第2节 永远不要接受首次报价",
        "第10节 遇到僵局时怎么办",
    ]
    # 两级容器的文档并入紧随其后的章节，不丢弃
    assert result.chapters[0].hrefs == ("text/p1.xhtml", "text/s1.xhtml", "text/c1.xhtml")
    assert result.chapters[2].hrefs == ("text/s2.xhtml", "text/c10.xhtml")


def test_uncatalogued_interval_keeps_its_own_kind():
    assert classify_interval(_interval("未编目", uncatalogued=True)) is IntervalKind.UNCATALOGUED


def test_chapters_get_sequential_keys_and_orders():
    chapters = normalize_chapters(
        (
            _interval("版权页", hrefs=("text/c.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
            _interval("第二章 乙", hrefs=("text/b.xhtml",), play_order=3),
        )
    )
    assert [c.chapter_key for c in chapters] == ["ch01", "ch02"]
    assert [c.order for c in chapters] == [1, 2]
    assert [c.title for c in chapters] == ["第一章 甲", "第二章 乙"]


def test_sections_merge_into_the_preceding_chapter():
    result = normalize_chapters(
        (
            _interval("第一章 甲", hrefs=("text/a.xhtml",), depth=1, play_order=1),
            _interval("案例", hrefs=("text/a2.xhtml",), depth=2, play_order=2),
            _interval("第二章 乙", hrefs=("text/b.xhtml",), depth=1, play_order=3),
        )
    )
    assert len(result.chapters) == 2
    assert result.chapters[0].hrefs == ("text/a.xhtml", "text/a2.xhtml")
    assert result.chapters[0].section_labels == ("案例",)
    assert result.kind_counts["section"] == 1


def test_container_intervals_do_not_become_chapters_but_their_content_is_kept():
    """容器标题本身不是章节；它下面直接挂的文档并入下一章。"""
    chapters = normalize_chapters(
        (
            _interval("第一部分 甲", hrefs=("text/p1.xhtml",), play_order=1),
            _interval("第一章 乙", hrefs=("text/a.xhtml",), depth=1, play_order=2),
        )
    )
    assert [c.title for c in chapters] == ["第一章 乙"]
    assert chapters[0].hrefs == ("text/p1.xhtml", "text/a.xhtml")


def test_front_matter_and_uncatalogued_are_reported_not_silently_dropped():
    chapters = normalize_chapters(
        (
            _interval("未编目", hrefs=("text/cover.xhtml",), uncatalogued=True, play_order=0),
            _interval("目录", hrefs=("text/toc.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
        )
    )
    assert len(chapters) == 1
    excluded = normalize_chapters.last_excluded_hrefs  # type: ignore[attr-defined]
    assert set(excluded) == {"text/cover.xhtml", "text/toc.xhtml"}
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_chapters.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub.chapters'`。

- [ ] **Step 3: 实现 `epub/chapters.py`**

最后一个测试用了函数属性传递被排除的 href，那是不好的接口。改为返回值携带，因此实现返回
`NormalizedChapters`，并把该测试改成读返回值——先写实现，再回到 Step 4 修测试。

```python
"""把内容区间归一化为章节。

分类不是为了做出版学意义上的精确判断，只为回答一个工程问题：
哪些区间应该成为可引用的章节，哪些属于前置事项或未编目内容。
被排除的文档**必须被报告**，不能静默丢弃（规格 §8.2）。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from enum import Enum

from books_to_kg.epub.intervals import ContentInterval

#: 前置/后置事项标签。整词匹配，避免"前言不搭后语"这类正文标题被误判。
FRONT_MATTER_LABELS = frozenset(
    {
        "书名页", "版权页", "版权信息", "内容简介", "目录", "前言", "序", "序言",
        "致谢", "鸣谢", "作者简介", "译者序", "推荐序", "封面", "扉页", "insert",
        "cover", "title page", "copyright", "contents", "table of contents",
        "acknowledgements", "acknowledgments", "about the author",
    }
)

_PART_PATTERN = re.compile(r"^\s*(第\s*[0-9一二三四五六七八九十百]+\s*部分|part\s+[0-9ivxlc]+)", re.IGNORECASE)
_CHAPTER_PATTERN = re.compile(
    r"^\s*(第\s*[0-9一二三四五六七八九十百]+\s*[章节讲课]|chapter\s+[0-9ivxlc]+)", re.IGNORECASE
)


class IntervalKind(Enum):
    FRONT_MATTER = "front_matter"
    #: 标题容器：本身不是章节，其文档并入紧随其后的章节。
    CONTAINER = "container"
    CHAPTER = "chapter"
    SECTION = "section"
    UNCATALOGUED = "uncatalogued"


@dataclass(frozen=True)
class NormalizedChapter:
    chapter_key: str
    title: str
    order: int
    hrefs: tuple[str, ...]
    section_labels: tuple[str, ...] = ()


@dataclass(frozen=True)
class NormalizedChapters:
    chapters: tuple[NormalizedChapter, ...]
    excluded_hrefs: tuple[str, ...]
    kind_counts: dict[str, int] = field(default_factory=dict)


def classify_interval(
    interval: ContentInterval,
    *,
    has_deeper_follower: bool = False,
    open_chapter_depth: int | None = None,
) -> IntervalKind:
    """分类一个内容区间。

    **编号模式优先于深度。** 真实样书里带编号的章节可能出现在任意深度——《优势谈判》
    的 33 个「第 X 节」全在 depth 2，先按深度判定会把它们整体并进上级容器，
    章节边界和来源标题随之错位。

    未编号的区间才用深度与上下文判断：
    - depth 0：独立章节（如「引言 何谓优势谈判？」）；
    - 后面紧跟更深层区间：标题容器，文档并入下一章；
    - 比当前已开章节更深：小节，并入该章（如「第一章 架构之力」下的案例）；
    - 其余：它自己就是章节。

    `open_chapter_depth` 是最近一个已成章节的深度；`None` 表示尚未开章。
    """
    if interval.uncatalogued:
        return IntervalKind.UNCATALOGUED

    label = interval.label.strip()
    if label.casefold() in FRONT_MATTER_LABELS:
        return IntervalKind.FRONT_MATTER

    # 编号优先：先看是不是"第 X 部分"，再看是不是"第 X 章/节"
    if _PART_PATTERN.match(label):
        return IntervalKind.CONTAINER
    if _CHAPTER_PATTERN.match(label):
        return IntervalKind.CHAPTER

    if interval.depth == 0:
        return IntervalKind.CHAPTER
    if has_deeper_follower:
        return IntervalKind.CONTAINER
    if open_chapter_depth is not None and interval.depth > open_chapter_depth:
        return IntervalKind.SECTION
    return IntervalKind.CHAPTER


def _deeper_follower_flags(intervals: tuple[ContentInterval, ...]) -> list[bool]:
    """标注每个区间之后、下一个同层或更浅区间之前，是否存在更深层区间。"""
    flags = [False] * len(intervals)
    for index, interval in enumerate(intervals):
        for following in intervals[index + 1 :]:
            if following.depth <= interval.depth:
                break
            flags[index] = True
            break
    return flags


def normalize_chapters(intervals: tuple[ContentInterval, ...]) -> NormalizedChapters:
    chapters: list[NormalizedChapter] = []
    excluded: list[str] = []
    counts: dict[str, int] = {}
    # 容器标题下直接挂的文档，暂存到下一个章节
    pending_hrefs: list[str] = []
    flags = _deeper_follower_flags(intervals)

    open_chapter_depth: int | None = None

    for interval, has_deeper in zip(intervals, flags, strict=True):
        kind = classify_interval(
            interval, has_deeper_follower=has_deeper, open_chapter_depth=open_chapter_depth
        )
        counts[kind.value] = counts.get(kind.value, 0) + 1

        if kind in (IntervalKind.FRONT_MATTER, IntervalKind.UNCATALOGUED):
            excluded.extend(interval.hrefs)
            continue

        if kind is IntervalKind.CONTAINER:
            pending_hrefs.extend(interval.hrefs)
            continue

        if kind is IntervalKind.SECTION and chapters:
            previous = chapters[-1]
            chapters[-1] = NormalizedChapter(
                chapter_key=previous.chapter_key,
                title=previous.title,
                order=previous.order,
                hrefs=previous.hrefs + interval.hrefs,
                section_labels=previous.section_labels + (interval.label,),
            )
            continue

        order = len(chapters) + 1
        open_chapter_depth = interval.depth
        chapters.append(
            NormalizedChapter(
                chapter_key=f"ch{order:02d}",
                title=interval.label,
                order=order,
                hrefs=tuple(pending_hrefs) + interval.hrefs,
                section_labels=interval.secondary_labels,
            )
        )
        pending_hrefs = []

    # 尾部还挂着容器文档时并入最后一章，仍然不丢弃
    if pending_hrefs:
        if chapters:
            previous = chapters[-1]
            chapters[-1] = NormalizedChapter(
                chapter_key=previous.chapter_key,
                title=previous.title,
                order=previous.order,
                hrefs=previous.hrefs + tuple(pending_hrefs),
                section_labels=previous.section_labels,
            )
        else:
            excluded.extend(pending_hrefs)

    return NormalizedChapters(
        chapters=tuple(chapters), excluded_hrefs=tuple(excluded), kind_counts=counts
    )
```

- [ ] **Step 4: 把测试改为读返回值**

`normalize_chapters` 现在返回 `NormalizedChapters`。修改所有断言，并把最后一个测试改为：

```python
def test_chapters_get_sequential_keys_and_orders():
    result = normalize_chapters(
        (
            _interval("版权页", hrefs=("text/c.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
            _interval("第二章 乙", hrefs=("text/b.xhtml",), play_order=3),
        )
    )
    assert [c.chapter_key for c in result.chapters] == ["ch01", "ch02"]
    assert [c.order for c in result.chapters] == [1, 2]
    assert [c.title for c in result.chapters] == ["第一章 甲", "第二章 乙"]


def test_front_matter_and_uncatalogued_are_reported_not_silently_dropped():
    result = normalize_chapters(
        (
            _interval("未编目", hrefs=("text/cover.xhtml",), uncatalogued=True, play_order=0),
            _interval("目录", hrefs=("text/toc.xhtml",), play_order=1),
            _interval("第一章 甲", hrefs=("text/a.xhtml",), play_order=2),
        )
    )
    assert len(result.chapters) == 1
    assert set(result.excluded_hrefs) == {"text/cover.xhtml", "text/toc.xhtml"}
    assert result.kind_counts["front_matter"] == 1
    assert result.kind_counts["uncatalogued"] == 1
```

其余用到 `chapters` 的测试同样改为 `result.chapters`。

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_chapters.py -v`
Expected: 21 passed（含 parametrize 展开）。

- [ ] **Step 6: 提交**

```bash
git add parser/books_to_kg/epub/chapters.py parser/tests/test_chapters.py
git commit -m "feat(parser): normalise nav intervals into classified chapters"
```

---

## Task 9：HTML block 提取与文本规范化

**Files:**
- Create: `parser/books_to_kg/epub/blocks.py`
- Test: `parser/tests/test_blocks.py`

- [ ] **Step 1: 写失败测试**

```python
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.epub.blocks import extract_blocks, normalize_text


def test_normalize_collapses_whitespace_and_strips():
    assert normalize_text("  甲   乙\n\n丙  ", DEFAULT_PARSER_CONFIG) == "甲 乙 丙"


def test_normalize_uses_nfc_not_nfkc():
    # NFKC 会把全角括号折成半角，那是改写原文
    assert normalize_text("（甲）", DEFAULT_PARSER_CONFIG) == "（甲）"
    # NFC 仍然合成组合字符
    assert normalize_text("é", DEFAULT_PARSER_CONFIG) == "é"


def test_extracts_paragraphs_in_document_order():
    html = "<html><body><p>第一段。</p><p>第二段。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("第一段。", "第二段。")


def test_headings_are_kept_as_blocks():
    html = "<html><body><h1>标题</h1><p>正文。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("标题", "正文。")


def test_list_items_and_blockquotes_are_blocks():
    html = "<html><body><ul><li>甲</li><li>乙</li></ul><blockquote>引文。</blockquote></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG)[0] == ("甲", "乙", "引文。")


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
    html = "<html><body><p>甲\u200b乙丙。</p></body></html>"
    blocks, removed = extract_blocks(html, DEFAULT_PARSER_CONFIG)
    assert "\u200b" not in blocks[0]
    assert removed >= 1


def test_extraction_is_deterministic():
    html = "<html><body><p>甲。</p><p>乙。</p></body></html>"
    assert extract_blocks(html, DEFAULT_PARSER_CONFIG) == extract_blocks(html, DEFAULT_PARSER_CONFIG)
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_blocks.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.epub.blocks'`。

- [ ] **Step 3: 实现 `epub/blocks.py`**

```python
"""XHTML → 段落文本。

只用标准库 html.parser：确定性是硬要求，BeautifulSoup 会依环境挑不同后端。
"""

from __future__ import annotations

import re
import unicodedata
from html.parser import HTMLParser

from books_to_kg.config import ParserConfig
from books_to_kg.vendor.sanitize import sanitize_extracted_text

#: 会独立成段的块级标签。
BLOCK_TAGS = frozenset(
    {"p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "dd", "dt", "pre", "td"}
)

#: 内容完全丢弃的标签。
DROP_TAGS = frozenset({"script", "style", "head", "title"})

_WHITESPACE = re.compile(r"\s+")


def normalize_text(raw: str, config: ParserConfig) -> str:
    """NFC + 折叠空白 + 去首尾。刻意不用 NFKC——那会改写原文外观。"""
    normalized = unicodedata.normalize(config.unicode_normalization, raw)
    return _WHITESPACE.sub(" ", normalized).strip()


class _BlockCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[str] = []
        self._stack: list[str] = []
        self._buffer: list[str] = []
        self._drop_depth = 0

    def _flush(self) -> None:
        text = "".join(self._buffer)
        self._buffer = []
        if text.strip():
            self.blocks.append(text)

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in DROP_TAGS:
            self._drop_depth += 1
            return
        if self._drop_depth:
            return
        if tag in BLOCK_TAGS:
            # 进入嵌套块级元素前先结算已积累的裸文本，避免 div>p 被算两次
            self._flush()
            self._stack.append(tag)
        elif tag == "br":
            self._buffer.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in DROP_TAGS:
            self._drop_depth = max(0, self._drop_depth - 1)
            return
        if self._drop_depth:
            return
        if tag in BLOCK_TAGS:
            self._flush()
            if self._stack and self._stack[-1] == tag:
                self._stack.pop()

    def handle_data(self, data: str) -> None:
        if self._drop_depth:
            return
        self._buffer.append(data)

    def close(self) -> None:  # type: ignore[override]
        super().close()
        self._flush()


def extract_blocks(html: str, config: ParserConfig) -> tuple[tuple[str, ...], int]:
    """返回 (段落, 被清理的不可见字符数)。

    清理复用 vendored `sanitize_extracted_text`——零宽空格、双向控制符等不可见字符
    会污染 textHash，让内容相同的段落产生不同锚点。清理数量要写进 parse-report。
    """
    collector = _BlockCollector()
    collector.feed(html)
    collector.close()

    result: list[str] = []
    removed_total = 0
    for raw in collector.blocks:
        cleaned, removed = sanitize_extracted_text(raw)
        removed_total += removed
        text = normalize_text(cleaned, config)
        if len(text) >= config.min_paragraph_characters:
            result.append(text)
    return tuple(result), removed_total
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_blocks.py -v`
Expected: 12 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/epub/blocks.py parser/tests/test_blocks.py
git commit -m "feat(parser): extract normalised paragraph blocks from xhtml"
```

---

## Task 10：anchorId 与上下文指纹

规格 §8.2：`anchorId = hash(spineHref, normalizedTextHash, occurrenceIndexAmongSameHash)`；`previousHash` / `nextHash` 限定在同一 spine document，边界写 `null`。

**Files:**
- Create: `parser/books_to_kg/anchors.py`
- Test: `parser/tests/test_anchors.py`

- [ ] **Step 1: 写失败测试**

```python
from books_to_kg.anchors import ParagraphInput, build_anchors


def _inputs(*pairs):
    return tuple(
        ParagraphInput(spine_href=href, chapter_key="ch01", text=text) for href, text in pairs
    )


def test_anchor_id_shape_matches_the_typescript_schema():
    anchors = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    assert anchors[0].anchor_id.startswith("pa_")
    assert len(anchors[0].anchor_id) == len("pa_") + 12
    assert anchors[0].anchor_id[3:].islower() or anchors[0].anchor_id[3:].isdigit() or True
    import re

    assert re.fullmatch(r"pa_[a-z0-9]+", anchors[0].anchor_id)


def test_anchor_id_is_deterministic():
    first = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    second = build_anchors(_inputs(("text/a.xhtml", "甲。")))
    assert first[0].anchor_id == second[0].anchor_id


def test_same_text_in_different_documents_gets_different_ids():
    anchors = build_anchors(_inputs(("text/a.xhtml", "同样的话。"), ("text/b.xhtml", "同样的话。")))
    assert anchors[0].anchor_id != anchors[1].anchor_id


def test_duplicate_text_in_one_document_is_disambiguated_by_occurrence_index():
    anchors = build_anchors(_inputs(("text/a.xhtml", "重复。"), ("text/a.xhtml", "重复。")))
    assert anchors[0].occurrence_index == 0
    assert anchors[1].occurrence_index == 1
    assert anchors[0].anchor_id != anchors[1].anchor_id


def test_text_hash_is_shared_by_identical_text():
    anchors = build_anchors(_inputs(("text/a.xhtml", "重复。"), ("text/b.xhtml", "重复。")))
    assert anchors[0].text_hash == anchors[1].text_hash


def test_context_hashes_are_scoped_to_one_document():
    anchors = build_anchors(
        _inputs(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"), ("text/b.xhtml", "丙。"))
    )
    assert anchors[0].previous_hash is None
    assert anchors[0].next_hash == anchors[1].text_hash
    # 文档边界：a 的最后一段没有后继，b 的第一段没有前驱
    assert anchors[1].next_hash is None
    assert anchors[2].previous_hash is None
    assert anchors[2].next_hash is None


def test_paragraph_order_is_global_and_one_based():
    anchors = build_anchors(_inputs(("text/a.xhtml", "甲。"), ("text/b.xhtml", "乙。")))
    assert [a.paragraph_order for a in anchors] == [1, 2]


def test_no_anchor_id_collisions_on_a_large_duplicate_set():
    pairs = [("text/a.xhtml", "完全一样的一段话。") for _ in range(500)]
    anchors = build_anchors(_inputs(*pairs))
    assert len({a.anchor_id for a in anchors}) == 500
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_anchors.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.anchors'`。

- [ ] **Step 3: 实现 `anchors.py`**

```python
"""段落地址。

anchorId 只由 (spineHref, textHash, occurrenceIndex) 决定——不含 chapterKey、不含段落序号。
章节归一化规则改变时 anchorId 必须保持不变，这是 §8.2 要的性质。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

from books_to_kg.canonical import sha256_of

ANCHOR_ID_HEX_LENGTH = 12


@dataclass(frozen=True)
class ParagraphInput:
    spine_href: str
    chapter_key: str
    text: str


@dataclass(frozen=True)
class Anchor:
    anchor_id: str
    spine_href: str
    fragment: str | None
    text_hash: str
    occurrence_index: int
    previous_hash: str | None
    next_hash: str | None
    chapter_key: str
    paragraph_order: int
    text: str


def compute_anchor_id(spine_href: str, text_hash: str, occurrence_index: int) -> str:
    payload = "\x00".join((spine_href, text_hash, str(occurrence_index)))
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"pa_{digest[:ANCHOR_ID_HEX_LENGTH]}"


def build_anchors(paragraphs: tuple[ParagraphInput, ...]) -> tuple[Anchor, ...]:
    hashes = [sha256_of(item.text) for item in paragraphs]

    # occurrenceIndex 只在同一 spine document 内计数
    seen: dict[tuple[str, str], int] = {}
    occurrences: list[int] = []
    for item, text_hash in zip(paragraphs, hashes, strict=True):
        key = (item.spine_href, text_hash)
        index = seen.get(key, 0)
        occurrences.append(index)
        seen[key] = index + 1

    anchors: list[Anchor] = []
    for position, (item, text_hash, occurrence) in enumerate(
        zip(paragraphs, hashes, occurrences, strict=True)
    ):
        same_doc_before = position > 0 and paragraphs[position - 1].spine_href == item.spine_href
        same_doc_after = (
            position + 1 < len(paragraphs)
            and paragraphs[position + 1].spine_href == item.spine_href
        )
        anchors.append(
            Anchor(
                anchor_id=compute_anchor_id(item.spine_href, text_hash, occurrence),
                spine_href=item.spine_href,
                fragment=None,
                text_hash=text_hash,
                occurrence_index=occurrence,
                previous_hash=hashes[position - 1] if same_doc_before else None,
                next_hash=hashes[position + 1] if same_doc_after else None,
                chapter_key=item.chapter_key,
                paragraph_order=position + 1,
                text=item.text,
            )
        )
    return tuple(anchors)
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_anchors.py -v`
Expected: 8 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/anchors.py parser/tests/test_anchors.py
git commit -m "feat(parser): compute deterministic paragraph anchors with context hashes"
```

---

## Task 11：解析流水线与 Book Package 落盘

**Files:**
- Create: `parser/books_to_kg/pipeline.py`
- Create: `parser/books_to_kg/package_writer.py`
- Test: `parser/tests/test_pipeline.py`

- [ ] **Step 1: 写失败测试**

```python
import json
from pathlib import Path

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.package_writer import write_book_package
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _book(tmp_path):
    return build_epub(
        tmp_path / "b.epub",
        docs=[
            FixtureDoc(href="text/cover.xhtml", paragraphs=("封面文字。",)),
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/cover.xhtml"),
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def test_parses_chapters_paragraphs_and_anchors(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    assert [c.chapter_key for c in result.chapters] == ["ch01", "ch02"]
    assert len(result.anchors) == 3
    assert result.excluded_hrefs == ("text/cover.xhtml",)


def test_every_anchor_belongs_to_a_chapter(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    chapter_keys = {c.chapter_key for c in result.chapters}
    assert {a.chapter_key for a in result.anchors} <= chapter_keys


def test_writes_the_five_package_files(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "compiled" / "books" / "fixture-book"
    write_book_package(out, result)
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json", "full-text.md"):
        assert (out / name).is_file(), name


def test_core_files_are_byte_identical_across_runs(tmp_path):
    source = _book(tmp_path)
    first = tmp_path / "a"
    second = tmp_path / "b"
    for target in (first, second):
        write_book_package(target, parse_epub(source, book_key="fixture-book", config=DEFAULT_PARSER_CONFIG))
    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert (first / name).read_bytes() == (second / name).read_bytes(), name


def test_core_files_carry_no_timestamps_or_machine_paths(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        text = (out / name).read_text(encoding="utf-8")
        assert "generatedAt" not in text
        assert str(tmp_path) not in text
        assert text.endswith("\n")


def test_manifest_records_fingerprint_and_granularity(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["bookKey"] == "fixture-book"
    assert manifest["parserFingerprint"].startswith("parser_")
    assert manifest["sourceSha256"].startswith("sha256:")
    assert manifest["sourceGranularity"] == "paragraph"
    assert "sourceFile" in manifest


def test_paragraphs_jsonl_has_one_object_per_line(tmp_path):
    result = parse_epub(_book(tmp_path), book_key="fixture-book", config=DEFAULT_PARSER_CONFIG)
    out = tmp_path / "pkg"
    write_book_package(out, result)
    lines = (out / "paragraphs.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 3
    first = json.loads(lines[0])
    assert set(first) == {"anchorId", "chapterKey", "order", "text"}


def test_protected_content_aborts_without_writing_anchors(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    result = parse_epub(path, book_key="enc-book", config=DEFAULT_PARSER_CONFIG)
    assert result.traceability_status == "unsupported"
    assert result.unsupported_reason == "protected_content"
    assert result.anchors == ()
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_pipeline.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.pipeline'`。

- [ ] **Step 3: 实现 `pipeline.py`**

```python
"""串起 EPUB 解析全链路，产出 Book Package 的内存表示。

本模块只读输入文件，不写产物——落盘在 package_writer.py。
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor, ParagraphInput, build_anchors
from books_to_kg.config import ParserConfig, parser_fingerprint
from books_to_kg.epub.blocks import extract_blocks
from books_to_kg.epub.chapters import NormalizedChapter, normalize_chapters
from books_to_kg.epub.container import read_container
from books_to_kg.epub.encryption import EncryptionVerdict, classify_encryption
from books_to_kg.epub.intervals import build_intervals
from books_to_kg.epub.nav import read_nav_targets


@dataclass(frozen=True)
class ParseResult:
    book_key: str
    source_file: str
    source_sha256: str
    parser_fingerprint: str
    title: str
    author: str
    language: str
    chapters: tuple[NormalizedChapter, ...]
    anchors: tuple[Anchor, ...]
    excluded_hrefs: tuple[str, ...]
    #: 被排除文档中的正文字符数，用于按字符计算覆盖率
    excluded_body_character_count: int
    kind_counts: dict[str, int]
    nav_target_count: int
    resolvable_nav_target_count: int
    #: 目录来源：ncx | nav | none
    nav_source: str
    invisible_characters_removed: int
    #: OPF 中全部 linear spine href，Gate 0 用它做集合级覆盖核对。
    linear_spine_hrefs: tuple[str, ...]
    linear_spine_count: int
    traceability_status: str
    unsupported_reason: str | None
    encryption_verdict: str


def file_sha256(path: Path) -> str:
    """公开给 CLI 用：推导 bookKey 需要 hash，但不该为此把整本书解析两遍。"""
    return _file_sha256(path)


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return "sha256:" + digest.hexdigest()


def parse_epub(path: Path, *, book_key: str, config: ParserConfig) -> ParseResult:
    fingerprint = parser_fingerprint(config)
    source_sha = _file_sha256(path)
    container = read_container(path, config)
    verdict = classify_encryption(container)

    base = dict(
        book_key=book_key,
        source_file=path.name,
        source_sha256=source_sha,
        parser_fingerprint=fingerprint,
        title=container.title,
        author=container.author,
        language=container.language,
        linear_spine_hrefs=tuple(item.href for item in container.linear_spine),
        linear_spine_count=len(container.linear_spine),
        encryption_verdict=verdict.value,
    )

    if verdict is EncryptionVerdict.PROTECTED_CONTENT:
        # 受保护正文：中止该书，不产出任何锚点。错误信息不提供规避建议。
        return ParseResult(
            **base,
            chapters=(),
            anchors=(),
            excluded_hrefs=(),
            excluded_body_character_count=0,
            kind_counts={},
            nav_target_count=0,
            resolvable_nav_target_count=0,
            nav_source="none",
            invisible_characters_removed=0,
            traceability_status="unsupported",
            unsupported_reason="protected_content",
        )

    targets, nav_source = read_nav_targets(container)
    intervals = build_intervals(container, targets)
    normalized = normalize_chapters(intervals)

    paragraphs: list[ParagraphInput] = []
    sanitized_removed = 0
    for chapter in normalized.chapters:
        for href in chapter.hrefs:
            texts, removed = extract_blocks(container.read_text(href), config)
            sanitized_removed += removed
            for text in texts:
                paragraphs.append(
                    ParagraphInput(spine_href=href, chapter_key=chapter.chapter_key, text=text)
                )

    # 被排除文档也要量一次正文，否则无法判断"未编目内容占多少"
    excluded_characters = 0
    for href in normalized.excluded_hrefs:
        texts, removed = extract_blocks(container.read_text(href), config)
        sanitized_removed += removed
        excluded_characters += sum(len(text) for text in texts)

    return ParseResult(
        **base,
        chapters=normalized.chapters,
        anchors=build_anchors(tuple(paragraphs)),
        excluded_hrefs=normalized.excluded_hrefs,
        excluded_body_character_count=excluded_characters,
        kind_counts=normalized.kind_counts,
        nav_target_count=len(targets),
        resolvable_nav_target_count=sum(1 for target in targets if target.resolvable),
        nav_source=nav_source,
        invisible_characters_removed=sanitized_removed,
        traceability_status="degraded",  # Task 12 的 ready 判定会覆写
        unsupported_reason=None,
    )
```

- [ ] **Step 4: 实现 `package_writer.py`**

```python
"""Book Package 落盘。

`chapters.json` / `paragraphs.jsonl` / `anchors.json` 是逐字节确定性文件：
不含生成时间、机器路径或耗时。这三项只允许出现在 parse-report.json（Task 12）。
"""

from __future__ import annotations

from pathlib import Path

from books_to_kg.canonical import dumps_file, dumps_jsonl
from books_to_kg.config import BOOK_PACKAGE_SCHEMA_VERSION
from books_to_kg.pipeline import ParseResult


def manifest_payload(result: ParseResult) -> dict:
    return {
        "bookKey": result.book_key,
        "title": result.title,
        "author": result.author,
        "language": result.language,
        "sourceFile": result.source_file,
        "sourceSha256": result.source_sha256,
        "parserFingerprint": result.parser_fingerprint,
        "bookPackageSchemaVersion": BOOK_PACKAGE_SCHEMA_VERSION,
        "sourceGranularity": "paragraph",
        "traceabilityStatus": result.traceability_status,
        "contentType": "text",
    }


def chapters_payload(result: ParseResult) -> dict:
    anchors_by_chapter: dict[str, list[str]] = {}
    for anchor in result.anchors:
        anchors_by_chapter.setdefault(anchor.chapter_key, []).append(anchor.anchor_id)
    return {
        "bookKey": result.book_key,
        "chapters": [
            {
                "chapterKey": chapter.chapter_key,
                "title": chapter.title,
                "order": chapter.order,
                "anchorIds": anchors_by_chapter.get(chapter.chapter_key, []),
            }
            for chapter in result.chapters
        ],
    }


def anchors_payload(result: ParseResult) -> dict:
    return {
        "bookKey": result.book_key,
        "anchors": [
            {
                "anchorId": anchor.anchor_id,
                "spineHref": anchor.spine_href,
                "fragment": anchor.fragment,
                "textHash": anchor.text_hash,
                "occurrenceIndexAmongSameHash": anchor.occurrence_index,
                "previousHash": anchor.previous_hash,
                "nextHash": anchor.next_hash,
                "chapterKey": anchor.chapter_key,
                "paragraphOrder": anchor.paragraph_order,
            }
            for anchor in result.anchors
        ],
    }


def full_text_payload(result: ParseResult) -> str:
    lines: list[str] = []
    for chapter in result.chapters:
        lines.append(f"# {chapter.title}\n")
        for anchor in result.anchors:
            if anchor.chapter_key == chapter.chapter_key:
                lines.append(f"{anchor.text}\n")
        lines.append("")
    return "\n".join(lines)


def paragraphs_payload(result: ParseResult) -> str:
    return dumps_jsonl(
        {
            "anchorId": anchor.anchor_id,
            "chapterKey": anchor.chapter_key,
            "order": anchor.paragraph_order,
            "text": anchor.text,
        }
        for anchor in result.anchors
    )


def write_book_package(out_dir: Path, result: ParseResult) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "manifest.json").write_text(dumps_file(manifest_payload(result)), encoding="utf-8")
    (out_dir / "chapters.json").write_text(dumps_file(chapters_payload(result)), encoding="utf-8")
    (out_dir / "anchors.json").write_text(dumps_file(anchors_payload(result)), encoding="utf-8")
    (out_dir / "paragraphs.jsonl").write_text(paragraphs_payload(result), encoding="utf-8")
    (out_dir / "full-text.md").write_text(full_text_payload(result), encoding="utf-8")
```

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_pipeline.py -v`
Expected: 8 passed。

- [ ] **Step 6: 提交**

```bash
git add parser/books_to_kg/pipeline.py parser/books_to_kg/package_writer.py parser/tests/test_pipeline.py
git commit -m "feat(parser): assemble book package with byte-identical core files"
```

---

## Task 12：`ready` 判定与 `parse-report.json`

采用**方案 A**：`traceabilityStatus` 保持三态，不合格原因写 `unsupportedReason`。

**Files:**
- Create: `parser/books_to_kg/eligibility.py`
- Create: `parser/books_to_kg/report.py`
- Modify: `parser/books_to_kg/pipeline.py`
- Test: `parser/tests/test_eligibility.py`

- [ ] **Step 1: 写失败测试**

```python
from dataclasses import replace

from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import evaluate_eligibility
from books_to_kg.pipeline import parse_epub
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

#: 放宽门槛，让小夹具也能达到 ready
TEST_CONFIG = replace(
    DEFAULT_PARSER_CONFIG,
    min_paragraph_count=2,
    min_body_character_count=10,
    min_nav_coverage_ratio=0.5,
)


def _good_book(tmp_path):
    return build_epub(
        tmp_path / "good.epub",
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def test_a_well_formed_book_is_ready(tmp_path):
    result = parse_epub(_good_book(tmp_path), book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status == "ready"
    assert verdict.reason is None
    assert verdict.failures == ()


def test_too_few_paragraphs_is_not_ready(tmp_path):
    result = parse_epub(_good_book(tmp_path), book_key="b", config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    assert verdict.status == "degraded"
    assert verdict.reason == "insufficient_content"
    assert any("段落数" in failure for failure in verdict.failures)


def test_protected_content_stays_unsupported(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status == "unsupported"
    assert verdict.reason == "protected_content"


def test_coverage_is_measured_in_characters_not_documents(tmp_path):
    """一个巨大的未编目文档 + 若干很短的已编目文档，按文档数会误判为达标。"""
    path = build_epub(
        tmp_path / "skewed.epub",
        docs=[
            FixtureDoc(href="text/huge.xhtml", paragraphs=("长正文。" * 400,)),
            FixtureDoc(href="text/a.xhtml", paragraphs=("短。" * 3,)),
            FixtureDoc(href="text/b.xhtml", paragraphs=("短。" * 3,)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/huge.xhtml"),
            NavPoint(label="第一章 甲", target="text/a.xhtml"),
            NavPoint(label="第二章 乙", target="text/b.xhtml"),
        ],
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    # 3 个文档里 2 个已编目 = 67%，但正文字符覆盖率远低于 50%
    assert verdict.status != "ready"
    assert any("字符覆盖率" in failure for failure in verdict.failures)


def test_status_uses_the_three_state_enum_only(tmp_path):
    """方案 A：原因不编码进 traceabilityStatus。"""
    result = parse_epub(_good_book(tmp_path), book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status in {"ready", "degraded", "unsupported"}


def test_unresolvable_nav_targets_block_ready(tmp_path):
    path = build_epub(
        tmp_path / "ghost.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一段。", "第二段。"))],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="幽灵", target="text/missing.xhtml"),
        ],
    )
    result = parse_epub(path, book_key="b", config=TEST_CONFIG)
    verdict = evaluate_eligibility(result, TEST_CONFIG)
    assert verdict.status != "ready"
    assert any("nav target" in failure for failure in verdict.failures)


def test_error_message_offers_no_circumvention_advice(tmp_path):
    path = build_epub(
        tmp_path / "enc.epub",
        docs=[FixtureDoc(href="text/ch01.xhtml", paragraphs=("正文。",))],
        nav_points=[NavPoint(label="第一章 甲", target="text/ch01.xhtml")],
        encrypted_hrefs=("text/ch01.xhtml",),
        encryption_algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc",
    )
    verdict = evaluate_eligibility(parse_epub(path, book_key="b", config=TEST_CONFIG), TEST_CONFIG)
    joined = " ".join(verdict.failures)
    for forbidden in ("解除", "破解", "去除", "DRM", "工具"):
        assert forbidden not in joined
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_eligibility.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.eligibility'`。

- [ ] **Step 3: 实现 `eligibility.py`**

```python
"""入库资格判定。

方案 A：`traceabilityStatus` 只有 ready / degraded / unsupported 三态，
不合格的**原因**写进 `unsupportedReason`，不编码进状态枚举。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.config import ParserConfig
from books_to_kg.pipeline import ParseResult


@dataclass(frozen=True)
class EligibilityVerdict:
    status: str
    reason: str | None
    failures: tuple[str, ...]


def evaluate_eligibility(result: ParseResult, config: ParserConfig) -> EligibilityVerdict:
    if result.unsupported_reason == "protected_content":
        return EligibilityVerdict(
            status="unsupported",
            reason="protected_content",
            failures=("当前文件的受保护正文不受支持。",),
        )

    failures: list[str] = []

    if not result.chapters:
        failures.append("没有识别出任何章节。")

    per_chapter: dict[str, int] = {}
    for anchor in result.anchors:
        per_chapter[anchor.chapter_key] = per_chapter.get(anchor.chapter_key, 0) + 1

    thin = [
        c.chapter_key
        for c in result.chapters
        if per_chapter.get(c.chapter_key, 0) < config.min_chapter_paragraphs
    ]
    if thin:
        failures.append(
            f"有 {len(thin)} 个章节的段落数低于 {config.min_chapter_paragraphs}："
            f"{', '.join(thin[:5])}。"
        )

    if len(result.anchors) < config.min_paragraph_count:
        failures.append(
            f"段落数 {len(result.anchors)} 低于配置下限 {config.min_paragraph_count}。"
        )

    body_characters = sum(len(a.text) for a in result.anchors)
    if body_characters < config.min_body_character_count:
        failures.append(
            f"正文字符数 {body_characters} 低于配置下限 {config.min_body_character_count}。"
        )

    if result.nav_target_count and result.resolvable_nav_target_count != result.nav_target_count:
        unresolved = result.nav_target_count - result.resolvable_nav_target_count
        failures.append(f"有 {unresolved} 个 nav target 无法解析到 linear spine。")

    anchor_ids = [a.anchor_id for a in result.anchors]
    if len(anchor_ids) != len(set(anchor_ids)):
        failures.append("存在 anchorId 碰撞。")

    # 覆盖率按**正文字符**计，不按文档数：一个巨大的未编目文档和若干很短的已编目文档
    # 在文档维度上看起来"覆盖了大多数"，实际上正文大半在编目之外。
    covered_characters = sum(len(a.text) for a in result.anchors)
    uncovered_characters = result.excluded_body_character_count
    total_characters = covered_characters + uncovered_characters
    if total_characters:
        ratio = covered_characters / total_characters
        if ratio < config.min_nav_coverage_ratio:
            failures.append(
                f"nav 区间正文字符覆盖率 {ratio:.2f} 低于配置下限 "
                f"{config.min_nav_coverage_ratio}（已覆盖 {covered_characters} 字符，"
                f"未编目 {uncovered_characters} 字符）。"
            )

    if failures:
        return EligibilityVerdict(
            status="degraded", reason="insufficient_content", failures=tuple(failures)
        )
    return EligibilityVerdict(status="ready", reason=None, failures=())
```

- [ ] **Step 4: 实现 `report.py`**

```python
"""parse-report.json。

这是**唯一**允许写入生成时间、机器路径和耗时的产物；三个核心文件必须保持逐字节确定。
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from books_to_kg.canonical import dumps_file
from books_to_kg.eligibility import EligibilityVerdict
from books_to_kg.pipeline import ParseResult


def build_report(
    result: ParseResult,
    verdict: EligibilityVerdict,
    *,
    source_path: Path,
    duration_seconds: float,
    byte_identical_rerun: bool | None,
) -> dict:
    body_characters = sum(len(a.text) for a in result.anchors)
    short_chapters = [
        c.chapter_key
        for c in result.chapters
        if sum(1 for a in result.anchors if a.chapter_key == c.chapter_key) < 3
    ]
    text_counts: dict[str, int] = {}
    for anchor in result.anchors:
        text_counts[anchor.text_hash] = text_counts.get(anchor.text_hash, 0) + 1

    return {
        "parserName": "books-to-kg",
        "parserFingerprint": result.parser_fingerprint,
        "bookKey": result.book_key,
        "sourceFile": str(source_path),
        "sourceSha256": result.source_sha256,
        "sourceGranularity": "paragraph",
        "traceabilityStatus": verdict.status,
        "unsupportedReason": verdict.reason,
        "encryptionVerdict": result.encryption_verdict,
        "navTargetCount": result.nav_target_count,
        "navTargetResolvableCount": result.resolvable_nav_target_count,
        "navSource": result.nav_source,
        "invisibleCharactersRemoved": result.invisible_characters_removed,
        "linearSpineHrefs": list(result.linear_spine_hrefs),
        "linearSpineCount": result.linear_spine_count,
        "excludedHrefCount": len(result.excluded_hrefs),
        "excludedBodyCharacterCount": result.excluded_body_character_count,
        "intervalKindCounts": result.kind_counts,
        "chapterCount": len(result.chapters),
        "paragraphCount": len(result.anchors),
        "bodyCharacterCount": body_characters,
        "emptyChapterCount": sum(
            1
            for c in result.chapters
            if not any(a.chapter_key == c.chapter_key for a in result.anchors)
        ),
        "shortChapterKeys": short_chapters,
        "duplicateTextCandidateCount": sum(1 for count in text_counts.values() if count > 1),
        "byteIdenticalRerun": byte_identical_rerun,
        "eligibilityFailures": list(verdict.failures),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "durationSeconds": round(duration_seconds, 3),
    }


def write_report(out_dir: Path, report: dict) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "parse-report.json").write_text(dumps_file(report), encoding="utf-8")
```

- [ ] **Step 5: 让 pipeline 应用判定结果**

`pipeline.py` 末尾的 `return ParseResult(...)` 保持 `traceability_status="degraded"`；由调用方
（Task 13 的 `analyze`）执行 `evaluate_eligibility` 后用 `dataclasses.replace` 覆写。在
`ParseResult` 定义下方追加：

```python
def with_verdict(result: ParseResult, status: str, reason: str | None) -> ParseResult:
    """用资格判定结果覆写状态。pipeline 不依赖 eligibility，避免循环导入。"""
    from dataclasses import replace

    return replace(result, traceability_status=status, unsupported_reason=reason)
```

- [ ] **Step 6: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_eligibility.py -v`
Expected: 6 passed。

- [ ] **Step 7: 提交**

```bash
git add parser/books_to_kg/eligibility.py parser/books_to_kg/report.py parser/books_to_kg/pipeline.py parser/tests/test_eligibility.py
git commit -m "feat(parser): evaluate ingestion eligibility and emit parse report"
```

---

## Task 13：`analyze` 命令接线

**Files:**
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`

- [ ] **Step 1: 写失败测试**

先**删除**现有的 `test_commands_fail_loudly_until_p0_b`——`analyze` 从本任务起不再抛错，
把它改写为只覆盖 `build` / `update` / `resolve`。然后追加下列测试：

```python
import json
from dataclasses import replace

import pytest

from books_to_kg.cli import NotImplementedInPhase, derive_book_key, main
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub


def _book(tmp_path, name="sample.epub"):
    """只有 3 段，默认门槛（50 段 / 20000 字）下必然 degraded。"""
    return build_epub(
        tmp_path / name,
        docs=[
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("第一章第一段。", "第一章第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("第二章第一段。",)),
        ],
        nav_points=[
            NavPoint(label="第一章 甲", target="text/ch01.xhtml"),
            NavPoint(label="第二章 乙", target="text/ch02.xhtml"),
        ],
    )


def _ready_book(tmp_path, name="ready.epub"):
    """达到默认门槛的书：60 段、每段 400 字，共约 24,000 字。

    CLI 测试必须用真实门槛，不能靠注入宽松配置——那样就测不到"analyze 用的是
    DEFAULT_PARSER_CONFIG"这条合同。
    """
    paragraph = "这是一段用于测试的占位正文，需要足够长以越过正文字符下限。" * 13
    return build_epub(
        tmp_path / name,
        docs=[
            FixtureDoc(
                href=f"text/ch{index:02d}.xhtml",
                paragraphs=tuple(f"{paragraph}第{index}章第{n}段。" for n in range(20)),
            )
            for index in range(1, 4)
        ],
        nav_points=[
            NavPoint(label=f"第{index}章 占位", target=f"text/ch{index:02d}.xhtml")
            for index in range(1, 4)
        ],
    )


def test_derive_book_key_slugifies_ascii_filenames():
    assert derive_book_key("Advantage Negotiation.epub", "sha256:abcdef12") == "advantage-negotiation"


def test_derive_book_key_falls_back_to_hash_for_cjk_filenames():
    assert derive_book_key("优势谈判.epub", "sha256:abcdef1234") == "book-abcdef12"


def test_analyze_writes_a_book_package_for_a_ready_book(tmp_path):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    assert main(["analyze", str(source), "--out", str(out), "--book-key", "ready"]) == 0
    package = out / "books" / "ready"
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json", "parse-report.json"):
        assert (package / name).is_file(), name


def test_reanalysing_a_ready_book_as_degraded_removes_the_stale_package(tmp_path):
    """否则下游会继续读到上一次生成的、已经不再成立的来源。"""
    out = tmp_path / "compiled"
    ready = _ready_book(tmp_path)
    main(["analyze", str(ready), "--out", str(out), "--book-key", "same"])
    package = out / "books" / "same"
    assert (package / "anchors.json").is_file()

    degraded = _book(tmp_path, "degraded.epub")
    assert main(["analyze", str(degraded), "--out", str(out), "--book-key", "same"]) == 1
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert not (package / name).exists(), name
    assert (package / "parse-report.json").is_file()


def test_analyze_reports_eligibility(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    assert main(["analyze", str(source), "--out", str(out), "--book-key", "sample"]) == 1
    report = json.loads((out / "books" / "sample" / "parse-report.json").read_text(encoding="utf-8"))
    # 默认门槛下这本夹具太小，应报 degraded 而不是假装 ready
    assert report["traceabilityStatus"] == "degraded"
    assert report["unsupportedReason"] == "insufficient_content"
    assert report["paragraphCount"] == 3


def test_non_ready_books_do_not_get_a_book_package(tmp_path):
    """空章节或空 anchors 会违反 Book Package Schema；只写报告，不写非法产物。"""
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    package = out / "books" / "sample"
    assert (package / "parse-report.json").is_file()
    for name in ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert not (package / name).exists(), name


def test_rejects_book_keys_that_escape_the_output_directory(tmp_path):
    source = _book(tmp_path)
    for bad in ["../escaped", "a/../../b", "Sample", "sample_key", ""]:
        with pytest.raises(SystemExit):
            main(["analyze", str(source), "--out", str(tmp_path / "out"), "--book-key", bad])


def test_same_named_epubs_in_different_folders_abort_instead_of_overwriting(tmp_path):
    first = tmp_path / "one"
    second = tmp_path / "two"
    first.mkdir()
    second.mkdir()
    _book(first, "same.epub")
    _book(second, "same.epub")
    with pytest.raises(SystemExit, match="bookKey 冲突"):
        main(["analyze", str(first), str(second), "--out", str(tmp_path / "out")])


def test_duplicate_inputs_are_deduplicated(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    # 同一文件通过目录与显式路径各命中一次，不应触发 bookKey 冲突
    main(["analyze", str(tmp_path), str(source), "--out", str(out)])


def test_analyze_accepts_a_quoted_absolute_glob(tmp_path):
    """fish 未展开的带引号绝对 glob 也属于 CLI 声明支持的输入。"""
    source = _ready_book(tmp_path, "absolute-glob.epub")
    out = tmp_path / "compiled"
    pattern = str(tmp_path / "*.epub")
    assert main(["analyze", pattern, "--out", str(out)]) == 0
    assert source.is_file()
    assert any((out / "books").iterdir())


def test_analyze_records_byte_identical_rerun(tmp_path):
    source = _ready_book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    report = json.loads((out / "books" / "sample" / "parse-report.json").read_text(encoding="utf-8"))
    assert report["byteIdenticalRerun"] is True
    assert report["traceabilityStatus"] == "ready"


def test_analyze_never_writes_outside_the_out_directory(tmp_path):
    source = _book(tmp_path)
    out = tmp_path / "compiled"
    main(["analyze", str(source), "--out", str(out), "--book-key", "sample"])
    written = {p for p in tmp_path.rglob("*") if p.is_file()}
    assert all(str(p).startswith(str(out)) or p == source for p in written)


def test_build_and_update_still_raise(tmp_path):
    for argv in (["build", "x"], ["update", "x"]):
        with pytest.raises(NotImplementedInPhase):
            main(argv)
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_cli.py -v`
Expected: FAIL，`ImportError: cannot import name 'derive_book_key'`。

- [ ] **Step 3: 实现 `cli.py`**

完整替换文件内容：

```python
"""books-to-knowledge-graph 命令行入口。

P0-B 落地 `analyze`；`build` / `update` 在 P0-C 起接线，`resolve` 在 P0-D1。
未实现的命令显式抛错，不返回看似成功的空结果。
"""

from __future__ import annotations

import argparse
import glob
import re
import sys
import time
from pathlib import Path

from books_to_kg.canonical import dumps_file
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import EligibilityVerdict, evaluate_eligibility
from books_to_kg.package_writer import (
    anchors_payload,
    chapters_payload,
    paragraphs_payload,
    write_book_package,
)
from books_to_kg.pipeline import file_sha256, parse_epub, with_verdict
from books_to_kg.report import build_report, write_report

class NotImplementedInPhase(RuntimeError):
    """当前阶段尚未实现的能力。"""


def derive_book_key(filename: str, source_sha256: str) -> str:
    """从文件名推导临时 bookKey。

    语义 bookKey 由 P0-C 的 Agent 在创建 Collection 时指定；这里只保证
    可用、稳定且文件系统安全。中文文件名 slug 化后为空，回退到内容 hash。
    """
    stem = Path(filename).stem
    slug = re.sub(r"[^a-z0-9]+", "-", stem.lower()).strip("-")
    if slug:
        return slug
    digest = source_sha256.removeprefix("sha256:")
    return f"book-{digest[:8]}"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="books-to-knowledge-graph")
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze", help="入库资格预检，只生成 Book Package 与解析报告")
    analyze.add_argument("inputs", nargs="+", help="目录、文件或 glob")
    analyze.add_argument("--out", default="compiled", help="Book Package 输出根目录")
    analyze.add_argument("--book-key", help="指定 bookKey；只在单文件输入时可用")

    build = sub.add_parser("build", help="完整生成 Collection")
    build.add_argument("inputs", nargs="+", help="目录、文件或 glob")

    update = sub.add_parser("update", help="更新已有 Collection")
    update.add_argument("target", help="Collection UUID 或 route key")
    update.add_argument("inputs", nargs="*", help="可省略；省略时使用已记录的 sourceInputs")

    resolve = sub.add_parser("resolve", help="从当前 workspace 的本地来源解析 sourceKey")
    resolve.add_argument("--collection", required=True, help="不可变 Collection UUID")
    resolve.add_argument("--source", required=True, help="<bookKey/sourceLabel>")
    resolve.add_argument("--context", choices=["span", "chapter"], default="span")

    return parser


BOOK_KEY_PATTERN = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")

#: 只有 ready 才产出的核心文件。不合格时必须清除上一次留下的同名产物。
CORE_PACKAGE_FILES = (
    "manifest.json",
    "chapters.json",
    "paragraphs.jsonl",
    "anchors.json",
    "full-text.md",
)


def _resolve_inputs(patterns: list[str]) -> list[Path]:
    found: list[Path] = []
    for pattern in patterns:
        path = Path(pattern)
        if path.is_dir():
            found.extend(sorted(path.rglob("*.epub")))
        elif path.exists():
            found.append(path)
        else:
            # Path.glob() 不支持绝对模式；glob.glob() 同时覆盖绝对/相对模式，
            # 也允许 fish 用户用引号传入未被 shell 预展开的 glob。
            found.extend(Path(match) for match in sorted(glob.glob(pattern, recursive=True)))

    # 按解析后的绝对路径去重：同一文件可能被目录与显式路径同时命中
    unique: dict[Path, Path] = {}
    for path in found:
        if path.suffix.lower() == ".epub":
            unique.setdefault(path.resolve(), path)
    return [unique[key] for key in sorted(unique)]


def _safe_package_dir(out_root: Path, book_key: str) -> Path:
    """校验 bookKey 形态并确认输出路径没有逃出 out_root。"""
    if not BOOK_KEY_PATTERN.fullmatch(book_key):
        raise SystemExit(
            f"非法 bookKey：{book_key!r}。必须匹配 {BOOK_KEY_PATTERN.pattern}"
        )
    root = out_root.resolve()
    target = (root / "books" / book_key).resolve()
    if not target.is_relative_to(root):
        raise SystemExit(f"bookKey {book_key!r} 会写到输出目录之外：{target}")
    return target


def _core_snapshot(result) -> dict[str, str]:
    """核心三文件的内存快照，用于逐字节比较，不落盘。"""
    return {
        "chapters.json": dumps_file(chapters_payload(result)),
        "anchors.json": dumps_file(anchors_payload(result)),
        "paragraphs.jsonl": paragraphs_payload(result),
    }


def _analyze(args: argparse.Namespace) -> int:
    sources = _resolve_inputs(args.inputs)
    if not sources:
        raise SystemExit("没有找到任何 .epub 输入。V1 只支持 EPUB。")
    if args.book_key and len(sources) > 1:
        raise SystemExit("--book-key 只能用于单个输入文件。")

    out_root = Path(args.out)
    exit_code = 0
    assigned: dict[str, Path] = {}

    for source in sources:
        started = time.perf_counter()
        book_key = args.book_key or derive_book_key(source.name, file_sha256(source))

        # 不同目录下的同名 EPUB 会推出同一个 key；静默覆盖会毁掉先解析的那本
        if book_key in assigned:
            raise SystemExit(
                f"bookKey 冲突：{book_key!r} 同时来自\n  {assigned[book_key]}\n  {source}\n"
                f"请用 --book-key 逐个指定。"
            )
        assigned[book_key] = source
        package_dir = _safe_package_dir(out_root, book_key)

        result = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
        verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)

        # 逐字节复跑在内存中比较，避免先写坏产物再判断
        identical: bool | None = None
        if verdict.status != "unsupported":
            rerun = parse_epub(source, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
            identical = _core_snapshot(result) == _core_snapshot(rerun)
            if not identical:
                # Gate 0 的硬条件；不确定的解析结果不允许标 ready
                verdict = EligibilityVerdict(
                    status="degraded",
                    reason="nondeterministic_parse",
                    failures=verdict.failures + ("重复解析产出不一致，核心文件不可复现。",),
                )

        result = with_verdict(result, verdict.status, verdict.reason)

        # 只有 ready 才产出可供下游使用的 Book Package。
        # unsupported / degraded 只写报告——空章节或空 anchors 会违反 Book Package Schema，
        # 写出去等于给下游一个看似可用实则非法的产物。
        if verdict.status == "ready":
            write_book_package(package_dir, result)
        else:
            # 上一次可能是 ready 并留下了核心文件；本次不合格就必须清掉，
            # 否则下游会继续读到已经不成立的来源。
            for name in CORE_PACKAGE_FILES:
                (package_dir / name).unlink(missing_ok=True)
            exit_code = 1

        write_report(
            package_dir,
            build_report(
                result,
                verdict,
                source_path=source,
                duration_seconds=time.perf_counter() - started,
                byte_identical_rerun=identical,
            ),
        )
        print(
            f"{book_key}: {verdict.status}"
            f" · {len(result.chapters)} 章 · {len(result.anchors)} 段"
            f" · byte-identical={identical}"
        )
        for failure in verdict.failures:
            print(f"  - {failure}")
    return exit_code


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv if argv is not None else sys.argv[1:])
    if args.command == "analyze":
        return _analyze(args)
    phase = "P0-D1" if args.command == "resolve" else "P0-C"
    raise NotImplementedInPhase(f"`{args.command}` 将在 {phase} 实现。")


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_cli.py -v`
Expected: 全部通过（原有 6 条 + 新增 7 条）。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/cli.py parser/tests/test_cli.py
git commit -m "feat(parser): wire analyze command with eligibility preflight"
```

---

## Task 14：跨语言合同测试

Python 产出的 Book Package 必须通过 TypeScript 侧的 Zod schema。用**提交到版本控制的 golden 产物**做双向断言，避免在 CI 里跨语言互调。

**Files:**
- Create: `fixtures/book-package/contract/` （由 Task 14 Step 1 生成后提交）
- Create: `parser/tests/test_contract_golden.py`
- Create: `packages/schema/src/book-package-contract.test.ts`

- [ ] **Step 1: 生成 golden Book Package**

新建 `parser/tests/generate_golden.py`：

```python
"""生成跨语言合同用的 golden Book Package。

内容全部为占位文本，不来自任何真实书籍。
"""

from dataclasses import replace
from pathlib import Path

from books_to_kg.canonical import dumps_file
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import EligibilityVerdict, evaluate_eligibility
from books_to_kg.package_writer import (
    anchors_payload,
    chapters_payload,
    paragraphs_payload,
    write_book_package,
)
from books_to_kg.pipeline import parse_epub, with_verdict
from tests.fixtures.epub_builder import FixtureDoc, NavPoint, build_epub

GOLDEN_CONFIG = replace(
    DEFAULT_PARSER_CONFIG, min_paragraph_count=3, min_body_character_count=10, min_nav_coverage_ratio=0.5
)
GOLDEN_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "book-package" / "contract"


def build_source(tmp_dir: Path) -> Path:
    return build_epub(
        tmp_dir / "contract.epub",
        docs=[
            FixtureDoc(href="text/cover.xhtml", paragraphs=("占位封面文字。",)),
            FixtureDoc(href="text/ch01.xhtml", paragraphs=("占位第一段。", "占位第二段。")),
            FixtureDoc(href="text/ch02.xhtml", paragraphs=("占位第三段。",)),
        ],
        nav_points=[
            NavPoint(label="目录", target="text/cover.xhtml"),
            NavPoint(label="第一章 占位", target="text/ch01.xhtml"),
            NavPoint(label="第二章 占位", target="text/ch02.xhtml"),
        ],
        title="Contract Fixture",
        author="Contract Author",
    )


def generate(target: Path, tmp_dir: Path) -> None:
    result = parse_epub(build_source(tmp_dir), book_key="contract-book", config=GOLDEN_CONFIG)
    verdict = evaluate_eligibility(result, GOLDEN_CONFIG)
    write_book_package(target, with_verdict(result, verdict.status, verdict.reason))


if __name__ == "__main__":
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        generate(GOLDEN_DIR, Path(tmp))
    print(f"golden written to {GOLDEN_DIR}")
```

生成并提交：

```bash
uv run --directory parser python tests/generate_golden.py
```

Expected: 打印 golden 路径；`fixtures/book-package/contract/` 下出现五个文件。

- [ ] **Step 2: Python 侧写回归测试**

`parser/tests/test_contract_golden.py`:

```python
from pathlib import Path

from tests.generate_golden import GOLDEN_DIR, generate

CORE_FILES = ("manifest.json", "chapters.json", "paragraphs.jsonl", "anchors.json")


def test_golden_matches_current_parser_output(tmp_path):
    regenerated = tmp_path / "pkg"
    generate(regenerated, tmp_path)
    for name in CORE_FILES:
        assert (regenerated / name).read_bytes() == (GOLDEN_DIR / name).read_bytes(), (
            f"{name} 与 golden 不一致。若这是有意的解析行为变更，"
            f"请递增 PARSER_CODE_VERSION 并重新运行 tests/generate_golden.py。"
        )


def test_golden_is_committed():
    for name in CORE_FILES:
        assert (GOLDEN_DIR / name).is_file()
```

Run: `uv run --directory parser pytest tests/test_contract_golden.py -v`
Expected: 2 passed。

- [ ] **Step 3: TypeScript 侧写合同测试**

`packages/schema/src/book-package-contract.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  anchorsFileSchema,
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
} from "./index.js";

const GOLDEN = "fixtures/book-package/contract";

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(GOLDEN, name), "utf8"));
}

describe("python book package satisfies the typescript contract", () => {
  it("manifest parses", () => {
    const manifest = bookManifestSchema.parse(readJson("manifest.json"));
    expect(manifest.bookKey).toBe("contract-book");
    expect(manifest.sourceGranularity).toBe("paragraph");
    expect(manifest.traceabilityStatus).toBe("ready");
  });

  it("chapters parse and reference real anchors", () => {
    const chapters = chaptersFileSchema.parse(readJson("chapters.json"));
    const anchors = anchorsFileSchema.parse(readJson("anchors.json"));
    const known = new Set(anchors.anchors.map((anchor) => anchor.anchorId));
    for (const chapter of chapters.chapters) {
      expect(chapter.anchorIds.length).toBeGreaterThan(0);
      for (const anchorId of chapter.anchorIds) expect(known.has(anchorId)).toBe(true);
    }
  });

  it("every paragraph line parses and matches an anchor", () => {
    const anchors = anchorsFileSchema.parse(readJson("anchors.json"));
    const known = new Set(anchors.anchors.map((anchor) => anchor.anchorId));
    const lines = readFileSync(join(GOLDEN, "paragraphs.jsonl"), "utf8").trim().split("\n");
    expect(lines.length).toBe(anchors.anchors.length);
    for (const line of lines) {
      const record = paragraphRecordSchema.parse(JSON.parse(line));
      expect(known.has(record.anchorId)).toBe(true);
    }
  });

  it("core files carry no build timestamps", () => {
    for (const name of ["chapters.json", "anchors.json", "paragraphs.jsonl"]) {
      const raw = readFileSync(join(GOLDEN, name), "utf8");
      expect(raw).not.toContain("generatedAt");
      expect(raw.endsWith("\n")).toBe(true);
    }
  });

  it("python canonical json matches the typescript key ordering convention", () => {
    const raw = readFileSync(join(GOLDEN, "chapters.json"), "utf8");
    // 键递归排序：bookKey < chapters；且每个 chapter 内 anchorIds < chapterKey < order < title
    expect(raw.indexOf('"bookKey"')).toBeLessThan(raw.indexOf('"chapters"'));
    expect(raw.indexOf('"anchorIds"')).toBeLessThan(raw.indexOf('"chapterKey"'));
    expect(raw.indexOf('"chapterKey"')).toBeLessThan(raw.indexOf('"order"'));
    // 无多余空白
    expect(raw).not.toContain(": ");
    expect(raw).not.toContain(", ");
  });
});
```

- [ ] **Step 4: 运行两侧测试**

Run: `npm test && uv run --directory parser pytest`
Expected: 全部通过。TS 侧新增 5 tests。

- [ ] **Step 5: 提交**

```bash
git add fixtures/book-package parser/tests/generate_golden.py parser/tests/test_contract_golden.py packages/schema/src/book-package-contract.test.ts
git commit -m "test: pin python book package output against the typescript contract"
```

---
## Task 15 之前：lock 结构的两个决定

### 决定一：lock 必须自足，且隔离时不能丢掉旧指纹

规格 §8.2 的 lock 只有 `resolvedAnchorIds`，但 `anchorId = hash(spineHref, textHash, occurrenceIndex)` 是单向的，**无法反推 textHash**——迁移第一步「textHash 在当前书中唯一命中」根本无从执行。

也不能靠读上一版 Book Package 补：§10.1 明确 `compiled/` 可删除可重建；更根本的是 **parser fingerprint 变化后旧 Book Package 无法重建**，而 parser 升级恰恰是触发迁移的主要原因。

进一步：如果 `changed / ambiguous / missing` 时清空已解析锚点，lock 就丢掉了**唯一的迁移依据**——下次运行既无法重试，也解释不了候选从何而来。而这三种状态恰恰是最需要重试的。

因此把「最后确认的锚定」与「本次迁移尝试」分开：

```json
{
  "deadlock-peripheral-issues": {
    "confirmed": {
      "anchors": [
        {
          "anchorId": "pa_a81f",
          "textHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "previousHash": null,
          "nextHash": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        }
      ],
      "sourceSha256": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      "parserFingerprint": "parser_old"
    },
    "migration": {
      "status": "changed",
      "anchorOutcomes": [
        {
          "anchorId": "pa_a81f",
          "status": "changed",
          "candidateAnchorIds": ["pa_new"],
          "candidateBasis": "between_surviving_neighbours",
          "candidatesTruncated": false
        }
      ],
      "sourceSha256": "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "parserFingerprint": "parser_new",
      "anchorResolverFingerprint": "resolver_..."
    }
  }
}
```

`migration.status` 是 span 级聚合，等于全部 `anchorOutcomes` 中最严重的那个；候选逐 anchor
记录，因为一个 span 可能三段中两段 `unchanged`、一段 `changed`。

- `unchanged` / `moved`：内容按 hash 精确命中，无歧义，**自动提升**为新的 `confirmed`；
- `changed` / `ambiguous` / `missing`：`confirmed` **原样保留**，候选只写进 `migration`，
  由 Agent 回读确认后才提升；
- 用对象数组而不是三个平行数组：字段天然对齐，TS 侧不需要额外写长度一致性校验。

新增字段全是 hash，不是原文，**不占可携带摘录预算**。

### 决定二：`changed` 用幸存邻居的确定性推断，不用相似度

`SequenceMatcher` 需要旧正文，而 lock 里只有 hash。把 source 级 `quoteHint` 赋给 span 内每个 anchor 会系统性误判——多段来源时，第 2 段起是在拿第 1 段的开头去匹配别的段落。

存 per-anchor 限长旧正文能解决，但**撑破引文预算**：

| 书 | 正文 graphemes | 2% 预算 |
|---|---|---|
| 优势谈判 | 198,363 | 3,967 |
| 哈佛商学院谈判课 | 134,502 | **2,690** |

按 §3.4 每书约 12 个 source label：`quoteHint` 12 × 100 = 1,200，canonical quote 12 × 150 = 1,800，**已占 3,000**。再加每 anchor 60–100 graphemes 的旧正文（约 24 个 anchor/书）就是 4,400–5,400，接近哈佛那本预算的两倍。

而 `changed` **从来不是自动接受的状态**——按 §8.6 它必然隔离并交给 Agent 回读。相似度买到的只是一个候选提示，不值得为此撑破预算或引入需要校准的度量。

改用已经必须存的 context hash 做确定性推断：

```text
旧： [A, B, C]        锁在 B，previousHash=hA、nextHash=hC

新： [A, B', C]       hash(B) 未命中；hA 与 hC 都幸存且中间恰好隔一段
                     → changed，候选就是那一段

新： [A, C]           hA 与 hC 幸存且直接相邻，中间没有东西
                     → missing

新： [A, X, Y, C]     中间隔两段，说不清哪段是 B
                     → ambiguous，X 与 Y 都列为候选
```

规则是完整的 0 / 1 / >1，**不需要任何阈值**。候选过多时只截断诊断输出并标记 `candidatesTruncated`，**绝不改变迁移结论**。

代价是召回率：邻居一起改了就只能落 `missing`。但那本来就是说不清的情况——说不清就该说说不清，而不是拿相似度猜。相似度度量、阈值、tie epsilon 和长度预筛全部留到 P1，届时有真实样本可以校准。

> 这个方案不是在推断「新旧文本语义相似」，而是在确定性地寻找「旧位置上的替代候选」。
> 产品语义更诚实。

规格 §8.2「Source label 与 anchor lock」的示例与迁移顺序描述需要同步为上述结构。

---

## Task 15：Anchor Resolver config 与 fingerprint

**Files:**
- Create: `parser/books_to_kg/resolver/__init__.py`
- Create: `parser/books_to_kg/resolver/config.py`
- Modify: `packages/schema/src/locks.ts`
- Modify: `packages/schema/src/locks.test.ts`
- Modify: `packages/compiler/src/load-fixture.ts`（消费端跟着 lock 结构一起改）
- Modify: `packages/compiler/src/load-fixture.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `fixtures/ui/minimal/curation/books/fixture-{alpha,beta}/anchors.lock.json`
- Test: `parser/tests/test_resolver_config.py`

- [ ] **Step 1: 写失败测试**

```python
from dataclasses import replace

from books_to_kg.resolver.config import (
    DEFAULT_RESOLVER_CONFIG,
    normalize_for_matching,
    resolver_fingerprint,
)


def test_fingerprint_is_deterministic_and_shaped():
    value = resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    assert value == resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)
    assert value.startswith("resolver_")
    assert len(value) == len("resolver_") + 12


def test_every_config_field_changes_the_fingerprint():
    for field, value in (
        ("normalization_version", "other-v2"),
        ("candidate_report_version", "other-v2"),
        ("max_reported_candidates", 5),
    ):
        changed = replace(DEFAULT_RESOLVER_CONFIG, **{field: value})
        assert resolver_fingerprint(changed) != resolver_fingerprint(DEFAULT_RESOLVER_CONFIG), field


def test_fingerprint_tracks_unicode_data_version():
    """normalize_for_matching 用 NFKC，结果依赖 Unicode 数据版本。"""
    import unicodedata

    from books_to_kg.resolver.config import fingerprint_payload

    assert fingerprint_payload(DEFAULT_RESOLVER_CONFIG)["unicodedataVersion"] == unicodedata.unidata_version


def test_fingerprint_does_not_track_python_patch_version():
    """Option C 只用 hashing 与集合运算，没有版本敏感的 stdlib 行为。

    进 patch 版本会让每次 Python 补丁升级都产生无意义 lock diff，
    违反 §8.2「相同 Book Map 与 Book Package 不得产生无意义 lock diff」。
    """
    import sys

    from books_to_kg.resolver.config import fingerprint_payload

    # 断言取值本身，不做子串检查：3.12.12 的 micro 就是 "12"，
    # 而 "3.12" 本身包含 "12"，子串检查在这类版本上会假失败。
    payload = fingerprint_payload(DEFAULT_RESOLVER_CONFIG)
    assert payload["pythonVersion"] == f"{sys.version_info.major}.{sys.version_info.minor}"


def test_resolver_fingerprint_is_independent_of_parser_fingerprint():
    from books_to_kg.config import DEFAULT_PARSER_CONFIG, parser_fingerprint

    assert resolver_fingerprint(DEFAULT_RESOLVER_CONFIG) != parser_fingerprint(DEFAULT_PARSER_CONFIG)


def test_no_similarity_settings_in_v1():
    """相似度度量、阈值、tie epsilon 和长度预筛留到 P1。"""
    from dataclasses import fields

    names = {field.name for field in fields(DEFAULT_RESOLVER_CONFIG)}
    for absent in ("similarity_metric", "changed_threshold", "tie_epsilon", "length_ratio_prefilter"):
        assert absent not in names


def test_matching_normalization_is_looser_than_storage_normalization():
    assert normalize_for_matching("（甲）") == normalize_for_matching("(甲)")
    assert normalize_for_matching("Hello, World!") == normalize_for_matching("hello world")


def test_matching_normalization_is_idempotent():
    once = normalize_for_matching("甲、乙　丙。")
    assert normalize_for_matching(once) == once
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolver_config.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.resolver'`。

- [ ] **Step 3: 实现 `resolver/config.py`**

```python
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
```

`parser/books_to_kg/resolver/__init__.py`:

```python
"""Source label → 当前 anchorId 的迁移。"""
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_resolver_config.py -v`
Expected: 8 passed。

- [ ] **Step 5: 重写 TypeScript 侧的 lock schema**

完整替换 `packages/schema/src/locks.ts` 中 `anchorLockEntrySchema` 与 `anchorsLockSchema`：

```ts
/** 已确认锚定中的一个锚点。对象数组保证字段天然对齐。 */
const confirmedAnchorSchema = z
  .object({
    anchorId: anchorIdSchema,
    textHash: sha256Schema,
    previousHash: sha256Schema.nullable(),
    nextHash: sha256Schema.nullable(),
  })
  .strict();

/**
 * 最后一次被确认的锚定。
 * `changed / ambiguous / missing` 时它**原样保留**——否则 lock 会丢掉唯一的迁移依据，
 * 下次运行既无法重试也解释不了候选来源。
 */
const confirmedAnchoringSchema = z
  .object({
    anchors: z.array(confirmedAnchorSchema).min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
  })
  .strict();

/** `changed` 候选的推断依据。V1 不做语义相似度。 */
export const candidateBasisSchema = z.enum([
  "exact_hash",
  "context_disambiguation",
  "between_surviving_neighbours",
  "quote_hint_mismatch",
  "span_structure_mismatch",
  "none",
]);

/** 单个已确认锚点的迁移结果。逐 anchor 记录，避免多段 span 的候选被平铺后自相矛盾。 */
const anchorOutcomeSchema = z
  .object({
    /** 迁移前的 anchorId，用于把结果对回 confirmed.anchors */
    anchorId: anchorIdSchema,
    status: anchorMigrationStatusSchema,
    candidateAnchorIds: z.array(anchorIdSchema),
    candidateBasis: candidateBasisSchema,
    /** 诊断输出被截断。只影响本条记录的可读性，不改变 status。 */
    candidatesTruncated: z.boolean(),
  })
  .strict()
  .superRefine((outcome, ctx) => {
    if (outcome.status === "missing" && outcome.candidateAnchorIds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "missing 表示没有任何候选",
        path: ["candidateAnchorIds"],
      });
    }
    if (outcome.status !== "missing" && outcome.candidateAnchorIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${outcome.status} 必须至少给出一个候选`,
        path: ["candidateAnchorIds"],
      });
    }
    // 逐 anchor 才谈得上"恰好一个候选"；span 级聚合状态不受此约束
    if (
      ["unchanged", "moved", "changed"].includes(outcome.status) &&
      outcome.candidateAnchorIds.length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${outcome.status} 表示恰好一个候选；多个候选必须是 ambiguous`,
        path: ["candidateAnchorIds"],
      });
    }
  });

const migrationAttemptSchema = z
  .object({
    /** span 级聚合状态：取所有 anchorOutcomes 中最严重的一个。 */
    status: anchorMigrationStatusSchema,
    anchorOutcomes: z.array(anchorOutcomeSchema).min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
  })
  .strict()
  .superRefine((attempt, ctx) => {
    const severity = ["unchanged", "moved", "changed", "ambiguous", "missing"];
    const worst = attempt.anchorOutcomes.reduce(
      (acc, outcome) =>
        severity.indexOf(outcome.status) > severity.indexOf(acc) ? outcome.status : acc,
      "unchanged" as (typeof severity)[number],
    );
    if (attempt.status !== worst) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `span 级 status 必须等于最严重的 anchorOutcome（期望 ${worst}）`,
        path: ["status"],
      });
    }

    const seen = new Set<string>();
    for (const outcome of attempt.anchorOutcomes) {
      if (seen.has(outcome.anchorId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `anchorOutcomes 中 anchorId 重复：${outcome.anchorId}`,
          path: ["anchorOutcomes"],
        });
      }
      seen.add(outcome.anchorId);

      if (new Set(outcome.candidateAnchorIds).size !== outcome.candidateAnchorIds.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "candidateAnchorIds 不得重复",
          path: ["anchorOutcomes"],
        });
      }
    }
  });

export const anchorLockEntrySchema = z
  .object({
    confirmed: confirmedAnchoringSchema,
    migration: migrationAttemptSchema,
  })
  .strict()
  .superRefine((entry, ctx) => {
    const confirmed = entry.confirmed.anchors.map((anchor) => anchor.anchorId);
    const reported = entry.migration.anchorOutcomes.map((outcome) => outcome.anchorId);

    // 逐 anchor 记录必须覆盖每个已确认锚点：不多、不少。
    if (confirmed.length !== reported.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `anchorOutcomes 有 ${reported.length} 条，confirmed.anchors 有 ${confirmed.length} 个`,
        path: ["migration", "anchorOutcomes"],
      });
      return;
    }

    // `anchorOutcomes[].anchorId` 是**迁移前**的地址。
    // 隔离状态下 confirmed 未被提升，两者必须逐一相等；
    // unchanged / moved 已提升为新地址，此时只约束数量与顺序。
    const isolated = ["changed", "ambiguous", "missing"].includes(entry.migration.status);
    if (isolated && confirmed.some((id, index) => id !== reported[index])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "隔离状态下 confirmed 未提升，anchorOutcomes 必须逐一对应原 anchorId",
        path: ["migration", "anchorOutcomes"],
      });
    }
  });

export const anchorsLockSchema = z.record(semanticKeySchema, anchorLockEntrySchema);
```

改写 `packages/schema/src/locks.test.ts` 的 `anchorsLock` 夹具与整个 `anchorsLockSchema`
describe 块——旧夹具的 `resolvedAnchorIds` 字段已不复存在：

```ts
const ANCHOR_A = "pa_alpha01";
const ANCHOR_B = "pa_alpha02";
// 合法的 64 位 hex：夹具自身不满足 hash 合同的话，它挡不住任何东西
const SHA_OLD = `sha256:${"a1".repeat(32)}`;
const SHA_NEW = `sha256:${"b2".repeat(32)}`;

/** 默认构造 unchanged outcome；测试只覆写关心的字段。 */
function outcome(anchorId: string, overrides: Record<string, unknown> = {}) {
  return {
    anchorId,
    status: "unchanged",
    candidateAnchorIds: [anchorId],
    candidateBasis: "exact_hash",
    candidatesTruncated: false,
    ...overrides,
  };
}

const anchorsLock = {
  "deadlock-peripheral-issues": {
    confirmed: {
      anchors: [
        { anchorId: ANCHOR_A, textHash: SHA_OLD, previousHash: null, nextHash: SHA_NEW },
        { anchorId: ANCHOR_B, textHash: SHA_NEW, previousHash: SHA_OLD, nextHash: null },
      ],
      sourceSha256: SHA_OLD,
      parserFingerprint: "parser_fixture0",
    },
    migration: {
      status: "unchanged",
      anchorOutcomes: [outcome(ANCHOR_A), outcome(ANCHOR_B)],
      sourceSha256: SHA_OLD,
      parserFingerprint: "parser_fixture0",
      anchorResolverFingerprint: "resolver_fixture0",
    },
  },
};

/** 夹具有**两个** confirmed anchor —— outcomes 必须逐一覆盖，测试不能只写一条。 */
const CONFIRMED = anchorsLock["deadlock-peripheral-issues"]!.confirmed;
const BASE = anchorsLock["deadlock-peripheral-issues"]!.migration;

function entryWith(status: string, anchorOutcomes: unknown[]) {
  return { x: { confirmed: CONFIRMED, migration: { ...BASE, status, anchorOutcomes } } };
}

describe("anchorsLockSchema", () => {
  it("accepts a confirmed anchoring with a matching migration attempt", () => {
    expect(anchorsLockSchema.parse(anchorsLock)).toBeTruthy();
  });

  it("rejects an unknown status", () => {
    expect(anchorsLockSchema.safeParse(entryWith("ok", BASE.anchorOutcomes)).success).toBe(false);
  });

  it("rejects a timestamp field that would create noisy diffs", () => {
    const bad = {
      x: { confirmed: CONFIRMED, migration: { ...BASE, resolvedAt: "2026-07-28T00:00:00Z" } },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("keeps the confirmed anchoring when a migration is isolated", () => {
    const isolated = entryWith(
      "missing",
      CONFIRMED.anchors.map((anchor) => ({
        anchorId: anchor.anchorId,
        status: "missing",
        candidateAnchorIds: [],
        candidateBasis: "none",
        candidatesTruncated: false,
      })),
    );
    expect(anchorsLockSchema.parse(isolated).x!.confirmed.anchors).toEqual(CONFIRMED.anchors);
  });

  it("rejects an outcome list that does not cover every confirmed anchor", () => {
    /** 少写一条就等于悄悄放弃一个锚点的迁移结论。 */
    expect(anchorsLockSchema.safeParse(entryWith("unchanged", [outcome(ANCHOR_A)])).success).toBe(
      false,
    );
  });

  it("rejects a per-anchor changed with more than one candidate", () => {
    const bad = entryWith("changed", [
      outcome(ANCHOR_A, {
        status: "changed",
        candidateAnchorIds: ["pa_cccccccccccc", "pa_dddddddddddd"],
        candidateBasis: "between_surviving_neighbours",
      }),
      outcome(ANCHOR_B),
    ]);
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("allows a multi-anchor span to mix per-anchor statuses", () => {
    /** 一段 unchanged、一段 changed —— 旧的平铺结构在这里必然违反 schema。 */
    const mixed = entryWith("changed", [
      outcome(ANCHOR_A),
      outcome(ANCHOR_B, {
        status: "changed",
        candidateAnchorIds: ["pa_cccccccccccc"],
        candidateBasis: "between_surviving_neighbours",
      }),
    ]);
    expect(anchorsLockSchema.parse(mixed).x!.migration.status).toBe("changed");
  });

  it("rejects an isolated attempt whose outcomes drifted off the confirmed anchors", () => {
    const bad = entryWith("missing", [
      outcome(ANCHOR_A, { status: "missing", candidateAnchorIds: [], candidateBasis: "none" }),
      outcome("pa_somethingelse", {
        status: "missing",
        candidateAnchorIds: [],
        candidateBasis: "none",
      }),
    ]);
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts moved, where confirmed already holds the new addresses", () => {
    /** 提升之后 confirmed 是新 id，而 outcomes 记的是迁移**前**的 id：两者本就不同。 */
    const promoted = {
      x: {
        confirmed: {
          ...CONFIRMED,
          anchors: CONFIRMED.anchors.map((anchor, index) => ({
            ...anchor,
            anchorId: `pa_moved0000${index}`,
          })),
        },
        migration: {
          ...BASE,
          status: "moved",
          anchorOutcomes: CONFIRMED.anchors.map((anchor, index) =>
            outcome(anchor.anchorId, {
              status: "moved",
              candidateAnchorIds: [`pa_moved0000${index}`],
            }),
          ),
        },
      },
    };
    expect(anchorsLockSchema.parse(promoted).x!.migration.status).toBe("moved");
  });

  it("rejects a span status that is not the worst per-anchor status", () => {
    const bad = entryWith("unchanged", [
      outcome(ANCHOR_A, { status: "missing", candidateAnchorIds: [], candidateBasis: "none" }),
      outcome(ANCHOR_B),
    ]);
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });
});
```

- [ ] **Step 5: 迁移 Compiler 消费端**

改 Schema 而不改消费端，`npm test` 与整条编译链会直接失败——`load-fixture.ts` 与
`emit-dist-data.ts` 现在都读 `entry.resolvedAnchorIds`，这个字段已经不存在。

旧 schema 靠「隔离状态必须清空 `resolvedAnchorIds`」隐式保证了隔离来源进不了产物。
新结构下 `confirmed` **恒非空**，因此消费端必须显式区分“当前可用来源”与“待隔离来源”；
但 `changed / ambiguous / missing` 是维护状态，不是结构错误，`loadFixture()` 不得因此失败。

P0-B 只负责识别并向后传递 `isolatedSourceRefs`。P0-D1 才实现知识节点、边、视图和 Skill 的
完整依赖闭包与 degraded 发布门槛。在 D1 完成前，`buildDistData()` 遇到非空
`isolatedSourceRefs` 时返回专门的 `DependencyIsolationRequiredError`，不生成任何产物；
这表示“当前阶段尚未实现依赖隔离”，不是把锚点漂移误报成 schema 或策展结构错误。

`packages/compiler/src/load-fixture.ts`：

```ts
const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);

export type LoadedFixture = {
  readonly dataOrigin: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
  /** P0-D1 用它计算依赖闭包；P0-B 不把维护状态伪装成结构错误。 */
  readonly isolatedSourceRefs: readonly string[];
};

/** 校验可用来源，并返回需要依赖隔离的 scoped source ref。 */
function inspectLockSources(book: LoadedBook): string[] {
  const knownAnchors = new Set(book.anchors.anchors.map((anchor) => anchor.anchorId));
  const isolated: string[] = [];
  for (const label of Object.keys(book.bookMap.sources)) {
    const entry = book.anchorsLock[label];
    if (!entry) {
      throw new Error(`${book.manifest.bookKey}：source label ${label} 在 anchors.lock.json 中缺失`);
    }
    if (ISOLATED_MIGRATION_STATUSES.has(entry.migration.status)) {
      isolated.push(`${book.manifest.bookKey}/${label}`);
      continue;
    }
    for (const anchor of entry.confirmed.anchors) {
      if (!knownAnchors.has(anchor.anchorId)) {
        throw new Error(
          `${book.manifest.bookKey}：source label ${label} 解析到不存在的 anchorId ${anchor.anchorId}`,
        );
      }
    }
  }
  return isolated;
}
```

`loadFixture()` 把原来的 `assertLockCoversSources(book)` 调用移除：循环中只执行结构校验，
随后汇总维护状态并返回：

```ts
  for (const book of books) {
    validateBookPackageConsistency(book);
  }
  const isolatedSourceRefs = books.flatMap(inspectLockSources).sort();

  return {
    dataOrigin: marker.dataOrigin,
    routeKey: marker.routeKey,
    collection,
    books,
    connections,
    isolatedSourceRefs,
  };
```

`packages/compiler/src/emit-dist-data.ts` 的 `buildSourceSpans`，以及它上方那段注释：

```ts
/**
 * 定位一律走 `anchors.lock.json` 的 `confirmed.anchors`，不做标题匹配、不读 rangeHint、
 * 不用段落序号兜底。P0-D1 的依赖隔离完成前，含隔离来源的 fixture 不会进入本函数。
 */
```

```ts
      const anchorIds = book.anchorsLock[label]!.confirmed.anchors.map(
        (anchor) => anchor.anchorId,
      );
```

并在 `buildDistData()` 入口增加阶段性安全闸门：

```ts
export class DependencyIsolationRequiredError extends Error {
  constructor(readonly sourceRefs: readonly string[]) {
    super(`存在 ${sourceRefs.length} 个待隔离来源；需要 P0-D1 计算依赖闭包后才能生成 dist`);
    this.name = "DependencyIsolationRequiredError";
  }
}

export function buildDistData(fixture: LoadedFixture, options: BuildOptions = {}): DistData {
  if (fixture.isolatedSourceRefs.length > 0) {
    throw new DependencyIsolationRequiredError(fixture.isolatedSourceRefs);
  }
  // 原有实现继续
}
```

`packages/compiler/src/load-fixture.test.ts` 追加：

```ts
  it("reports an isolated source without classifying it as a structural load error", async () => {
    const root = await copyFixtureToTemp();
    const lockPath = join(root, "curation/books/fixture-alpha/anchors.lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    const entry = lock["deadlock-peripheral-issues"];
    entry.migration.status = "changed";
    entry.migration.anchorOutcomes = entry.confirmed.anchors.map(
      (anchor: { anchorId: string }) => ({
        anchorId: anchor.anchorId,
        status: "changed",
        candidateAnchorIds: ["pa_alphanew"],
        candidateBasis: "between_surviving_neighbours",
        candidatesTruncated: false,
      }),
    );
    await writeFile(lockPath, JSON.stringify(lock, null, 2));

    const fixture = await loadFixture(root);
    expect(fixture.isolatedSourceRefs).toEqual([
      "fixture-alpha/deadlock-peripheral-issues",
    ]);
    expect(() => buildDistData(fixture)).toThrow(DependencyIsolationRequiredError);
  });
```

测试文件从 `emit-dist-data.ts` 导入 `buildDistData` 与
`DependencyIsolationRequiredError`。该测试同时证明：加载阶段保留维护状态、P0-B 不会把旧
`confirmed` 写入 dist、P0-D1 仍能拿到精确的隔离入口。

同步改写 P0-A 的两个 fixture `anchors.lock.json` 为新结构，`sourceSha256` 与各 `textHash`
一律使用合法的 64 位 hex。

- [ ] **Step 6: 运行确认通过**

Run: `npm test`
Expected: 全部通过。Schema 侧 10 tests，Compiler 侧新增 1 个维护状态传递测试。

- [ ] **Step 7: 提交**

```bash
git add parser/books_to_kg/resolver parser/tests/test_resolver_config.py \
        packages/schema/src/locks.ts packages/schema/src/locks.test.ts \
        packages/compiler/src/load-fixture.ts packages/compiler/src/load-fixture.test.ts \
        packages/compiler/src/emit-dist-data.ts \
        fixtures/ui/minimal/curation/books
git commit -m "feat(resolver): split confirmed anchoring from migration attempts in the lock"
```

---

## Task 16：精确 hash 匹配（unchanged / moved）

**Files:**
- Create: `parser/books_to_kg/resolver/match.py`
- Test: `parser/tests/test_resolver_match.py`

- [ ] **Step 1: 写失败测试**

```python
from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.match import CandidateBasis, ConfirmedAnchor, MigrationStatus, migrate_anchor


def _current(*pairs):
    return build_anchors(
        tuple(ParagraphInput(spine_href=href, chapter_key="ch01", text=text) for href, text in pairs)
    )


def _confirmed(anchor):
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def test_identical_content_is_unchanged():
    anchors = _current(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"))
    outcome = migrate_anchor(_confirmed(anchors[0]), anchors, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.UNCHANGED
    assert outcome.candidate_anchor_ids == (anchors[0].anchor_id,)
    assert outcome.basis is CandidateBasis.EXACT_HASH


def test_same_text_moved_to_a_new_document_is_moved():
    before = _current(("text/a.xhtml", "会搬家的一段话。"))
    after = _current(("text/b.xhtml", "会搬家的一段话。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[0].anchor_id,)


def test_context_change_alone_does_not_affect_a_unique_hash_hit():
    """规格 §8.2 迁移顺序 1：上下文变化不影响唯一命中的结果。"""
    before = _current(("text/a.xhtml", "目标段。"), ("text/a.xhtml", "旧邻居。"))
    after = _current(("text/a.xhtml", "目标段。"), ("text/a.xhtml", "全新的邻居段落。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.UNCHANGED


def test_outcome_carries_the_new_fingerprints_for_promotion():
    anchors = _current(("text/a.xhtml", "甲。"), ("text/a.xhtml", "乙。"))
    outcome = migrate_anchor(_confirmed(anchors[0]), anchors, DEFAULT_RESOLVER_CONFIG)
    promoted = outcome.promoted_anchors
    assert promoted is not None
    assert promoted[0].text_hash == anchors[0].text_hash
    assert promoted[0].next_hash == anchors[1].text_hash


def test_isolated_statuses_do_not_promote():
    before = _current(("text/a.xhtml", "原文。"))
    after = _current(("text/a.xhtml", "毫不相干的另一段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING
    assert outcome.promoted_anchors is None
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.resolver.match'`。

- [ ] **Step 3: 实现 `resolver/match.py` 的精确匹配部分**

```python
"""单个已确认锚点的迁移。

迁移顺序（规格 §8.2）：
  1. textHash 唯一命中 → unchanged / moved（上下文变化不影响结果）
  2. textHash 多个候选 → 用同一 spine document 内的相邻 hash 消歧
  3. textHash 无命中 → 幸存邻居之间的间隙推断
  4. 无法消歧 → ambiguous
  5. 没有候选 → missing

序号、block 位置与 anchorId 字典序永远不作为兜底：说不清就是说不清。
V1 不做语义相似度判断。
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

from books_to_kg.anchors import Anchor
from books_to_kg.resolver.config import ResolverConfig


class MigrationStatus(Enum):
    UNCHANGED = "unchanged"
    MOVED = "moved"
    CHANGED = "changed"
    AMBIGUOUS = "ambiguous"
    MISSING = "missing"


class CandidateBasis(Enum):
    EXACT_HASH = "exact_hash"
    CONTEXT_DISAMBIGUATION = "context_disambiguation"
    BETWEEN_SURVIVING_NEIGHBOURS = "between_surviving_neighbours"
    #: hash 判定可迁移，但 quoteHint 不在解析出的 span 中——降级并保留候选供 Agent 核对
    QUOTE_HINT_MISMATCH = "quote_hint_mismatch"
    #: 候选锚点存在，但不再构成同章、顺序正确且连续的来源范围
    SPAN_STRUCTURE_MISMATCH = "span_structure_mismatch"
    NONE = "none"


#: 需要 Agent 回读、不自动提升为 confirmed 的状态。
ISOLATED_STATUSES = frozenset(
    {MigrationStatus.CHANGED, MigrationStatus.AMBIGUOUS, MigrationStatus.MISSING}
)


@dataclass(frozen=True)
class ConfirmedAnchor:
    """lock 中 `confirmed.anchors` 的一条。"""

    anchor_id: str
    text_hash: str
    previous_hash: str | None
    next_hash: str | None


@dataclass(frozen=True)
class MigrationOutcome:
    status: MigrationStatus
    #: **完整**候选集，不截断。截断只发生在写 lock 的报告字段时（见 lock.py）。
    #: 校验与提升必须用完整集合，否则一个 11 段的有效来源会因诊断上限被误降为 ambiguous。
    candidate_anchor_ids: tuple[str, ...]
    basis: CandidateBasis
    #: 仅当状态可自动提升时非空；隔离状态一律为 None。
    promoted_anchors: tuple[ConfirmedAnchor, ...] | None = None


def _as_confirmed(anchor: Anchor) -> ConfirmedAnchor:
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def _resolved(status: MigrationStatus, anchor: Anchor, basis: CandidateBasis) -> MigrationOutcome:
    return MigrationOutcome(
        status=status,
        candidate_anchor_ids=(anchor.anchor_id,),
        basis=basis,
        promoted_anchors=(_as_confirmed(anchor),),
    )


def _isolated(
    status: MigrationStatus,
    candidates: list[Anchor],
    basis: CandidateBasis,
    config: ResolverConfig,
) -> MigrationOutcome:
    """隔离状态：报告**完整**候选集，不提升。

    这里不截断——截断是诊断输出的事，放在 lock.py 写 payload 时做。
    在这里截断会让候选集参与后续校验时缺项。
    """
    del config  # 截断已移出本函数；保留参数避免调用点大改
    ordered = sorted(candidates, key=lambda anchor: anchor.paragraph_order)
    return MigrationOutcome(
        status=status,
        candidate_anchor_ids=tuple(anchor.anchor_id for anchor in ordered),
        basis=basis,
        promoted_anchors=None,
    )


def migrate_anchor(
    confirmed: ConfirmedAnchor, current: tuple[Anchor, ...], config: ResolverConfig
) -> MigrationOutcome:
    exact = [anchor for anchor in current if anchor.text_hash == confirmed.text_hash]

    if len(exact) == 1:
        anchor = exact[0]
        status = (
            MigrationStatus.UNCHANGED
            if anchor.anchor_id == confirmed.anchor_id
            else MigrationStatus.MOVED
        )
        return _resolved(status, anchor, CandidateBasis.EXACT_HASH)

    if len(exact) > 1:
        return _disambiguate(confirmed, exact, config)

    return _neighbour_gap(confirmed, current, config)
```

> `_disambiguate` 与 `_neighbour_gap` 在 Task 17 / 18 实现。本步先加占位让 Task 16 能跑：
>
> ```python
> def _disambiguate(confirmed, candidates, config):
>     raise NotImplementedError("Task 17")
>
>
> def _neighbour_gap(confirmed, current, config):
>     # Task 18 之前的临时行为：没有精确命中就是 missing
>     return MigrationOutcome(
>         status=MigrationStatus.MISSING,
>         candidate_anchor_ids=(),
>         basis=CandidateBasis.NONE,
>     )
> ```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: 5 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/resolver/match.py parser/tests/test_resolver_match.py
git commit -m "feat(resolver): migrate anchors by exact content hash"
```

---

## Task 17：同文候选的上下文消歧

**Files:**
- Modify: `parser/books_to_kg/resolver/match.py`
- Modify: `parser/tests/test_resolver_match.py`

- [ ] **Step 1: 追加失败测试**

```python
def test_duplicate_text_is_disambiguated_by_neighbours():
    before = _current(
        ("text/a.xhtml", "前文甲。"), ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "后文甲。")
    )
    after = _current(
        ("text/a.xhtml", "重复段。"),
        ("text/a.xhtml", "前文甲。"),
        ("text/a.xhtml", "重复段。"),
        ("text/a.xhtml", "后文甲。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[2].anchor_id,)
    assert outcome.basis is CandidateBasis.CONTEXT_DISAMBIGUATION


def test_one_sided_context_still_disambiguates():
    before = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "唯一后文。"))
    after = _current(
        ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"), ("text/a.xhtml", "唯一后文。")
    )
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MOVED
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_indistinguishable_duplicates_are_ambiguous_not_guessed():
    before = _current(("text/a.xhtml", "重复段。"))
    after = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert len(outcome.candidate_anchor_ids) == 2
    assert outcome.promoted_anchors is None


def test_equal_context_scores_never_break_ties_by_anchor_id():
    """两个候选上下文得分相同时必须 ambiguous，不能按 anchorId 或顺序挑一个。"""
    before = _current(("text/a.xhtml", "邻居。"), ("text/a.xhtml", "重复段。"))
    after = _current(
        ("text/a.xhtml", "邻居。"),
        ("text/a.xhtml", "重复段。"),
        ("text/b.xhtml", "邻居。"),
        ("text/b.xhtml", "重复段。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert set(outcome.candidate_anchor_ids) == {after[1].anchor_id, after[3].anchor_id}


def test_candidates_are_reported_in_paragraph_order():
    before = _current(("text/a.xhtml", "重复段。"))
    after = _current(("text/a.xhtml", "重复段。"), ("text/a.xhtml", "重复段。"))
    outcome = migrate_anchor(_confirmed(before[0]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.candidate_anchor_ids == (after[0].anchor_id, after[1].anchor_id)
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: FAIL，`NotImplementedError: Task 17`。

- [ ] **Step 3: 实现 `_disambiguate`**

替换占位：

```python
def _disambiguate(
    confirmed: ConfirmedAnchor, candidates: list[Anchor], config: ResolverConfig
) -> MigrationOutcome:
    """同文候选用相邻段落 hash 消歧。

    只有唯一最高分才接受。并列一律 ambiguous——按 anchorId 或段落顺序挑一个就是猜。
    """

    def score(anchor: Anchor) -> int:
        matched = 0
        if confirmed.previous_hash is not None and anchor.previous_hash == confirmed.previous_hash:
            matched += 1
        if confirmed.next_hash is not None and anchor.next_hash == confirmed.next_hash:
            matched += 1
        return matched

    best = max(score(anchor) for anchor in candidates)
    if best == 0:
        return _isolated(
            MigrationStatus.AMBIGUOUS, candidates, CandidateBasis.CONTEXT_DISAMBIGUATION, config
        )

    tied = [anchor for anchor in candidates if score(anchor) == best]
    if len(tied) > 1:
        return _isolated(
            MigrationStatus.AMBIGUOUS, tied, CandidateBasis.CONTEXT_DISAMBIGUATION, config
        )

    winner = tied[0]
    status = (
        MigrationStatus.UNCHANGED
        if winner.anchor_id == confirmed.anchor_id
        else MigrationStatus.MOVED
    )
    return _resolved(status, winner, CandidateBasis.CONTEXT_DISAMBIGUATION)
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: 10 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/resolver/match.py parser/tests/test_resolver_match.py
git commit -m "feat(resolver): disambiguate duplicate text by neighbour hashes"
```

---

## Task 18：幸存邻居间隙推断（changed / ambiguous / missing）

**Files:**
- Modify: `parser/books_to_kg/resolver/match.py`
- Modify: `parser/tests/test_resolver_match.py`

- [ ] **Step 1: 追加失败测试**

```python
def test_edited_paragraph_between_surviving_neighbours_is_changed():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始内容。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "改写后的内容。"), ("text/a.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.CHANGED
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)
    assert outcome.basis is CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS
    assert outcome.promoted_anchors is None


def test_deleted_paragraph_between_adjacent_neighbours_is_missing():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "将被删除。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING
    assert outcome.candidate_anchor_ids == ()


def test_multiple_paragraphs_in_the_gap_are_ambiguous():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"), ("text/a.xhtml", "新甲。"), ("text/a.xhtml", "新乙。"), ("text/a.xhtml", "后。")
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id, after[2].anchor_id)


def test_repeated_neighbours_producing_multiple_windows_are_ambiguous():
    """幸存邻居重复出现时会有多个可能窗口，必须 ambiguous，不能按顺序挑第一个。"""
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"),
        ("text/a.xhtml", "候选甲。"),
        ("text/a.xhtml", "后。"),
        ("text/a.xhtml", "前。"),
        ("text/a.xhtml", "候选乙。"),
        ("text/a.xhtml", "后。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert set(outcome.candidate_anchor_ids) == {after[1].anchor_id, after[4].anchor_id}


def test_one_sided_survival_yields_ambiguous_with_a_candidate():
    """只有一侧邻居幸存时无法区分"被改写"与"被删除后新插入"，给候选但不判 changed。"""
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "新内容。"), ("text/a.xhtml", "换了的后文。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_no_surviving_neighbour_is_missing():
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "全新甲。"), ("text/a.xhtml", "全新乙。"), ("text/a.xhtml", "全新丙。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING


def test_windows_spanning_two_spine_documents_are_never_promoted_to_changed():
    """邻居分处不同 spine document 的"窗口"不是真窗口。

    两侧 hash 都还在，但跨文档配对不成窗口；退回单边幸存，只能 ambiguous。
    关键是**不得**因此判成 changed —— 那等于凭一个假窗口给出唯一候选。
    """
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(("text/a.xhtml", "前。"), ("text/b.xhtml", "中间。"), ("text/b.xhtml", "后。"))
    outcome = migrate_anchor(_confirmed(before[1]), after, DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert outcome.candidate_anchor_ids == (after[1].anchor_id,)


def test_empty_book_is_missing():
    before = _current(("text/a.xhtml", "任意内容。"))
    outcome = migrate_anchor(_confirmed(before[0]), (), DEFAULT_RESOLVER_CONFIG)
    assert outcome.status is MigrationStatus.MISSING


def test_matching_returns_the_full_candidate_set_without_truncating():
    """截断是诊断输出的事。在匹配层截断会让候选集参与后续校验时缺项。"""
    from dataclasses import replace

    config = replace(DEFAULT_RESOLVER_CONFIG, max_reported_candidates=2)
    before = _current(("text/a.xhtml", "前。"), ("text/a.xhtml", "原始。"), ("text/a.xhtml", "后。"))
    after = _current(
        ("text/a.xhtml", "前。"),
        *[("text/a.xhtml", f"新{index}。") for index in range(5)],
        ("text/a.xhtml", "后。"),
    )
    outcome = migrate_anchor(_confirmed(before[1]), after, config)
    assert outcome.status is MigrationStatus.AMBIGUOUS
    assert len(outcome.candidate_anchor_ids) == 5
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: FAIL，间隙推断的 8 条新测试全部失败（占位实现一律返回 missing）。

- [ ] **Step 3: 实现 `_neighbour_gap`**

替换占位：

```python
def _positions_of(current: tuple[Anchor, ...], text_hash: str | None) -> list[int]:
    if text_hash is None:
        return []
    return [index for index, anchor in enumerate(current) if anchor.text_hash == text_hash]


def _minimal_windows(
    current: tuple[Anchor, ...], before: list[int], after: list[int]
) -> list[tuple[int, int]]:
    """只保留最近邻窗口。

    邻居重复出现时把每个 previous 与每个 next 两两配对，会造出跨越整段重复块的"窗口"，
    连幸存邻居自己都会被算成候选。旧位置的定义是 previous 紧邻其前、next 紧邻其后，
    所以只有最近邻配对才可能是原来的邻域。规则确定性，不需要阈值。
    """

    def same_document(start: int, end: int) -> bool:
        return current[start].spine_href == current[end].spine_href

    windows: set[tuple[int, int]] = set()
    for start in before:
        nearest = next((end for end in after if end > start and same_document(start, end)), None)
        if nearest is not None:
            windows.add((start, nearest))
    for end in after:
        nearest = next(
            (start for start in reversed(before) if start < end and same_document(start, end)),
            None,
        )
        if nearest is not None:
            windows.add((nearest, end))
    return sorted(windows)


def _neighbour_gap(
    confirmed: ConfirmedAnchor, current: tuple[Anchor, ...], config: ResolverConfig
) -> MigrationOutcome:
    """在幸存邻居之间寻找旧位置上的替代候选。

    这不是语义相似度推断——它只回答"旧位置现在是什么"。
    窗口必须落在同一 spine document 内，否则不是真窗口。
    """
    missing = MigrationOutcome(
        status=MigrationStatus.MISSING, candidate_anchor_ids=(), basis=CandidateBasis.NONE
    )
    if not current:
        return missing

    before = _positions_of(current, confirmed.previous_hash)
    after = _positions_of(current, confirmed.next_hash)
    windows = _minimal_windows(current, before, after)

    if windows:
        gaps = [current[start + 1 : end] for start, end in windows]
        if len(windows) == 1:
            gap = gaps[0]
            if not gap:
                return missing
            if len(gap) == 1:
                return MigrationOutcome(
                    status=MigrationStatus.CHANGED,
                    candidate_anchor_ids=(gap[0].anchor_id,),
                    basis=CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
                    promoted_anchors=None,
                )
            return _isolated(
                MigrationStatus.AMBIGUOUS,
                list(gap),
                CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
                config,
            )

        # 多个窗口：邻居重复出现，说不清是哪一个。不按顺序挑第一个。
        merged = [anchor for gap in gaps for anchor in gap]
        if not merged:
            return missing
        unique = {anchor.anchor_id: anchor for anchor in merged}
        return _isolated(
            MigrationStatus.AMBIGUOUS,
            list(unique.values()),
            CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
            config,
        )

    # 单边幸存：能给候选，但无法区分"被改写"与"被删除后新插入" → ambiguous
    single_sided: list[Anchor] = []
    for start in before:
        following = start + 1
        if following < len(current) and current[following].spine_href == current[start].spine_href:
            single_sided.append(current[following])
    for end in after:
        preceding = end - 1
        if preceding >= 0 and current[preceding].spine_href == current[end].spine_href:
            single_sided.append(current[preceding])

    if not single_sided:
        return missing

    unique = {anchor.anchor_id: anchor for anchor in single_sided}
    return _isolated(
        MigrationStatus.AMBIGUOUS,
        list(unique.values()),
        CandidateBasis.BETWEEN_SURVIVING_NEIGHBOURS,
        config,
    )
```

- [ ] **Step 4: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_resolver_match.py -v`
Expected: 19 passed。

- [ ] **Step 5: 提交**

```bash
git add parser/books_to_kg/resolver/match.py parser/tests/test_resolver_match.py
git commit -m "feat(resolver): infer changed candidates from surviving neighbours"
```

---

## Task 19：`anchors.lock.json` 读写与迁移

**Files:**
- Create: `parser/books_to_kg/resolver/lock.py`
- Create: `parser/books_to_kg/resolver/resolve.py`
- Create: `fixtures/book-package/contract/anchors.lock.json`
- Modify: `parser/tests/generate_golden.py`
- Modify: `packages/schema/src/book-package-contract.test.ts`
- Test: `parser/tests/test_resolver_lock.py`

- [ ] **Step 1: 写失败测试**

```python
import pytest

from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.lock import (
    SourceLabelDeclaration,
    create_lock,
    migrate_lock,
    read_lock,
    write_lock,
)

# 合法的 64 位 hex：Step 6 的 golden 会把 Python 写出的 lock 交给 Zod 解析，
# `sha256:old` 这种占位串不满足 hash 合同，会在跨语言合同上直接失败。
OLD_SHA, NEW_SHA = f"sha256:{'a1' * 32}", f"sha256:{'b2' * 32}"
OLD_FP, NEW_FP = "parser_old0000000", "parser_new0000000"


def _build(*texts, href="text/a.xhtml"):
    return build_anchors(
        tuple(ParagraphInput(spine_href=href, chapter_key="ch01", text=text) for text in texts)
    )


def _declaration(anchors, start=0, end=None, label="deadlock", quote_hint=None):
    span = anchors[start : (end if end is not None else start + 1)]
    return SourceLabelDeclaration(
        label=label,
        anchor_ids=tuple(a.anchor_id for a in span),
        quote_hint=quote_hint if quote_hint is not None else span[0].text[:20],
    )


def _create(anchors, declarations):
    return create_lock(
        declarations, anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )


def test_create_lock_stores_confirmed_fingerprints():
    anchors = _build("甲乙丙。", "丁戊己。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    entry = lock["deadlock"]
    assert [a["anchorId"] for a in entry["confirmed"]["anchors"]] == [
        anchors[0].anchor_id, anchors[1].anchor_id
    ]
    assert entry["confirmed"]["anchors"][0]["textHash"] == anchors[0].text_hash
    assert entry["migration"]["status"] == "unchanged"
    assert len(entry["migration"]["anchorOutcomes"]) == 2
    assert entry["migration"]["anchorResolverFingerprint"].startswith("resolver_")


def test_create_lock_rejects_a_quote_hint_that_is_not_in_the_span():
    """首次确认也必须过交叉校验；错误引文不该被固化成 confirmed。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    lying = SourceLabelDeclaration(
        label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="这句话不在原文里"
    )
    with pytest.raises(LockError, match="quoteHint"):
        _create(anchors, [lying])


def test_create_lock_rejects_an_empty_quote_hint():
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    empty = SourceLabelDeclaration(
        label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="   "
    )
    with pytest.raises(LockError, match="quoteHint"):
        _create(anchors, [empty])


def test_duplicate_source_labels_are_rejected_not_silently_overwritten():
    """字典推导会让后一条静默覆盖前一条。source label 是稳定身份，覆盖等于丢失。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。", "丁戊己。")
    clashing = [_declaration(anchors, label="same"), _declaration(anchors, start=1, label="same")]
    with pytest.raises(LockError, match="重复声明"):
        _create(anchors, clashing)
    with pytest.raises(LockError, match="重复声明"):
        migrate_lock(
            {}, clashing, anchors, source_sha256=OLD_SHA,
            parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
        )


def test_duplicate_anchor_ids_within_one_span_are_rejected():
    """anchorOutcomes 逐 anchor 对应 confirmed.anchors，重复项会让对应关系无法成立。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("甲乙丙。")
    repeated = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=(anchors[0].anchor_id, anchors[0].anchor_id),
        quote_hint=anchors[0].text,
    )
    with pytest.raises(LockError, match="重复引用"):
        _create(anchors, [repeated])


def test_create_lock_rejects_non_contiguous_or_reversed_spans():
    """SourceSpan 是连续原文范围，不是任意段落集合。"""
    from books_to_kg.resolver.lock import LockError

    anchors = _build("第一段。", "第二段。", "第三段。")
    for anchor_ids in (
        (anchors[0].anchor_id, anchors[2].anchor_id),
        (anchors[1].anchor_id, anchors[0].anchor_id),
    ):
        declaration = SourceLabelDeclaration(
            label="deadlock",
            anchor_ids=anchor_ids,
            quote_hint="第一段。" if anchor_ids[0] == anchors[0].anchor_id else "第二段。",
        )
        with pytest.raises(LockError, match="同章、顺序正确且连续"):
            _create(anchors, [declaration])


def test_create_lock_rejects_a_cross_chapter_span():
    from books_to_kg.resolver.lock import LockError

    anchors = build_anchors(
        (
            ParagraphInput(spine_href="text/a.xhtml", chapter_key="ch01", text="第一章。"),
            ParagraphInput(spine_href="text/b.xhtml", chapter_key="ch02", text="第二章。"),
        )
    )
    declaration = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=tuple(anchor.anchor_id for anchor in anchors),
        quote_hint="第一章。",
    )
    with pytest.raises(LockError, match="同章、顺序正确且连续"):
        _create(anchors, [declaration])


def test_migration_isolates_a_span_that_is_no_longer_contiguous():
    """各段 hash 都能精确命中，也不能把插入内容跨过去后自动提升。"""
    before = _build("第一段。", "第二段。")
    lock = _create(before, [_declaration(before, end=2)])
    after = _build("第一段。", "新插入段。", "第二段。")
    migrated = migrate_lock(
        lock,
        [_declaration(before, end=2)],
        after,
        source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "ambiguous"
    assert all(
        outcome["candidateBasis"] == "span_structure_mismatch"
        for outcome in entry["migration"]["anchorOutcomes"]
    )
    assert entry["confirmed"] == lock["deadlock"]["confirmed"]


def test_migrate_lock_adds_newly_declared_labels():
    """只遍历旧 lock 会让本次新增的 source label 直接消失。"""
    anchors = _build("甲乙丙。", "丁戊己。")
    lock = _create(anchors, [_declaration(anchors, label="first")])
    migrated = migrate_lock(
        lock,
        [_declaration(anchors, label="first"), _declaration(anchors, start=1, label="second")],
        anchors,
        source_sha256=OLD_SHA, parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert set(migrated) == {"first", "second"}
    assert migrated["second"]["migration"]["status"] == "unchanged"


def test_multi_anchor_span_records_per_anchor_outcomes():
    """两段 unchanged、一段 changed —— 平铺候选会自相矛盾，逐 anchor 记录才自洽。"""
    before = _build("第一段内容。", "第二段内容。", "中间段。", "第四段内容。")
    lock = _create(before, [_declaration(before, start=1, end=3)])
    after = _build("第一段内容。", "第二段内容。", "改写过的中间段。", "第四段内容。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1, end=3)], after,
        source_sha256=NEW_SHA, parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    outcomes = migrated["deadlock"]["migration"]["anchorOutcomes"]
    assert [o["status"] for o in outcomes] == ["unchanged", "changed"]
    assert migrated["deadlock"]["migration"]["status"] == "changed"
    for outcome in outcomes:
        assert len(outcome["candidateAnchorIds"]) == 1


def test_truncation_never_affects_the_migration_decision():
    """11 段有效来源不该因为诊断上限被误降为 ambiguous。"""
    from dataclasses import replace

    anchors = _build(*[f"第{index}段内容。" for index in range(12)])
    declaration = SourceLabelDeclaration(
        label="deadlock",
        anchor_ids=tuple(a.anchor_id for a in anchors[:11]),
        quote_hint=anchors[0].text,
    )
    config = replace(DEFAULT_RESOLVER_CONFIG, max_reported_candidates=2)
    lock = create_lock(
        [declaration], anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP, config=config
    )
    migrated = migrate_lock(
        lock, [declaration], anchors, source_sha256=OLD_SHA,
        parser_fingerprint=OLD_FP, config=config,
    )
    assert migrated["deadlock"]["migration"]["status"] == "unchanged"
    assert len(migrated["deadlock"]["confirmed"]["anchors"]) == 11


def test_write_lock_is_atomic_and_leaves_no_temp_files(tmp_path):
    anchors = _build("甲乙丙。")
    lock = _create(anchors, [_declaration(anchors)])
    path = tmp_path / "anchors.lock.json"
    write_lock(path, lock)
    write_lock(path, lock)
    assert [p.name for p in tmp_path.iterdir()] == ["anchors.lock.json"]


def test_round_trip_is_byte_stable(tmp_path):
    anchors = _build("甲。", "乙。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    path = tmp_path / "anchors.lock.json"
    write_lock(path, lock)
    first = path.read_bytes()
    write_lock(path, read_lock(path))
    assert path.read_bytes() == first
    assert first.endswith(b"\n")
    assert b"generatedAt" not in first


def test_unchanged_content_keeps_confirmed_and_reports_unchanged():
    anchors = _build("甲。", "乙。")
    lock = _create(anchors, [_declaration(anchors)])
    migrated = migrate_lock(
        lock, [_declaration(anchors)], anchors, source_sha256=OLD_SHA,
        parser_fingerprint=OLD_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] == "unchanged"


def test_moved_content_promotes_the_new_address():
    before = _build("会搬家的一段话。", href="text/a.xhtml")
    lock = _create(before, [_declaration(before)])
    after = _build("会搬家的一段话。", href="text/b.xhtml")
    migrated = migrate_lock(
        lock, [_declaration(before)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "moved"
    assert [a["anchorId"] for a in entry["confirmed"]["anchors"]] == [after[0].anchor_id]
    assert entry["confirmed"]["sourceSha256"] == NEW_SHA


def test_isolated_migration_preserves_the_previous_confirmed_anchoring():
    """最关键的一条：隔离时旧依据必须原样保留，否则下次运行无从重试。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    original_confirmed = lock["deadlock"]["confirmed"]

    # 只改中间那段。Option C 靠幸存邻居定位，两侧邻居也跟着改就没有窗口可言，
    # 结论会是 missing 而不是 changed。
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "changed"
    outcome = entry["migration"]["anchorOutcomes"][0]
    assert outcome["anchorId"] == before[1].anchor_id
    assert outcome["candidateAnchorIds"] == [after[1].anchor_id]
    assert outcome["candidateBasis"] == "between_surviving_neighbours"
    # confirmed 一字未动
    assert entry["confirmed"] == original_confirmed


def test_losing_both_neighbours_is_missing_not_changed():
    """两侧邻居一起改掉就没有窗口了。说不清就该说说不清，不能硬凑一个候选。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前。", "改写后的内容。", "后。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] == "missing"
    assert migrated["deadlock"]["migration"]["anchorOutcomes"][0]["candidateAnchorIds"] == []


def test_an_isolated_entry_can_be_retried_on_the_next_run():
    """因为 confirmed 保留了旧指纹，下一次运行仍能重新推断。"""
    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    declarations = [_declaration(before, start=1)]

    first = migrate_lock(
        lock, declarations, after, source_sha256=NEW_SHA, parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    second = migrate_lock(
        first, declarations, after, source_sha256=NEW_SHA, parser_fingerprint=NEW_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    assert second["deadlock"]["migration"] == first["deadlock"]["migration"]


def test_quote_hint_cross_check_downgrades_to_ambiguous():
    """规格 §8.2：hash 说可迁移但 quoteHint 不在 span 中，必须降级。"""
    anchors = _build("甲乙丙丁。")
    lock = _create(anchors, [_declaration(anchors)])
    lying = [
        SourceLabelDeclaration(
            label="deadlock", anchor_ids=(anchors[0].anchor_id,), quote_hint="这句话根本不在原文里"
        )
    ]
    migrated = migrate_lock(
        lock, lying, anchors, source_sha256=OLD_SHA, parser_fingerprint=OLD_FP,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    entry = migrated["deadlock"]
    assert entry["migration"]["status"] == "ambiguous"
    # 每条 outcome 也必须同步降级，否则违反"span status == 最严重 outcome"
    assert all(o["status"] == "ambiguous" for o in entry["migration"]["anchorOutcomes"])
    assert all(o["candidateBasis"] == "quote_hint_mismatch" for o in entry["migration"]["anchorOutcomes"])
    assert entry["confirmed"] == lock["deadlock"]["confirmed"]


def test_multi_anchor_span_takes_the_worst_status():
    anchors = _build("保留的一段内容。", "将被替换的一段内容。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    after = _build("保留的一段内容。", "毫不相干的全新内容文字。")
    migrated = migrate_lock(
        lock, [_declaration(anchors, end=2)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert migrated["deadlock"]["migration"]["status"] in {"changed", "ambiguous", "missing"}
    assert migrated["deadlock"]["confirmed"] == lock["deadlock"]["confirmed"]


def test_all_five_statuses_exist():
    from books_to_kg.resolver.match import MigrationStatus

    assert {status.value for status in MigrationStatus} == {
        "unchanged", "moved", "changed", "ambiguous", "missing",
    }
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolver_lock.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.resolver.lock'`。

- [ ] **Step 3: 实现 `resolver/lock.py`**

```python
"""anchors.lock.json 读写与迁移。

lock 是 source label 跨 Parser 版本的**唯一**连续性载体：`compiled/` 可删除重建，
旧 Book Package 在 parser 升级后无法重建，因此 lock 必须自足携带旧内容指纹。

`confirmed` 只在能够自动提升时更新；隔离状态下原样保留，否则下次运行无从重试。
"""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from books_to_kg.anchors import Anchor
from books_to_kg.canonical import dumps_file
from books_to_kg.resolver.config import ResolverConfig, normalize_for_matching, resolver_fingerprint
from books_to_kg.resolver.match import (
    ISOLATED_STATUSES,
    CandidateBasis,
    ConfirmedAnchor,
    MigrationOutcome,
    MigrationStatus,
    migrate_anchor,
)

_SEVERITY = {
    MigrationStatus.UNCHANGED: 0,
    MigrationStatus.MOVED: 1,
    MigrationStatus.CHANGED: 2,
    MigrationStatus.AMBIGUOUS: 3,
    MigrationStatus.MISSING: 4,
}


class LockError(RuntimeError):
    """lock 无法建立或迁移。"""


@dataclass(frozen=True)
class SourceLabelDeclaration:
    """book-map.yaml 中的一条来源声明。P0-B 由测试构造，P0-C 由 Agent 写。"""

    label: str
    anchor_ids: tuple[str, ...]
    quote_hint: str


def _as_confirmed(anchor: Anchor) -> ConfirmedAnchor:
    return ConfirmedAnchor(
        anchor_id=anchor.anchor_id,
        text_hash=anchor.text_hash,
        previous_hash=anchor.previous_hash,
        next_hash=anchor.next_hash,
    )


def _span_text(anchors: list[Anchor]) -> str:
    """段落之间必须有分隔符，否则前一段结尾与后一段开头会粘成不存在的字符串。"""
    return normalize_for_matching("\n\n".join(anchor.text for anchor in anchors))


def _quote_hint_matches(declaration: SourceLabelDeclaration, anchors: list[Anchor]) -> bool:
    if not declaration.quote_hint.strip():
        return False
    return normalize_for_matching(declaration.quote_hint) in _span_text(anchors)


def _span_is_contiguous(resolved: list[Anchor], all_anchors: tuple[Anchor, ...]) -> bool:
    """来源必须是同一逻辑章节中按书序排列的连续段落。

    逻辑章节可以跨 Calibre split 形成的多个 spine document，因此这里按 Book Package
    的全局 anchor 顺序判断，而不是强制 href 相同。
    """
    if not resolved or len({anchor.chapter_key for anchor in resolved}) != 1:
        return False
    position_by_id = {anchor.anchor_id: index for index, anchor in enumerate(all_anchors)}
    positions = [position_by_id[anchor.anchor_id] for anchor in resolved]
    return positions == list(range(positions[0], positions[0] + len(positions)))


def _confirmed_payload(anchors: list[ConfirmedAnchor], sha: str, parser_fp: str) -> dict:
    return {
        "anchors": [
            {
                "anchorId": anchor.anchor_id,
                "textHash": anchor.text_hash,
                "previousHash": anchor.previous_hash,
                "nextHash": anchor.next_hash,
            }
            for anchor in anchors
        ],
        "sourceSha256": sha,
        "parserFingerprint": parser_fp,
    }


def _outcome_payload(anchor_id: str, outcome: MigrationOutcome, config: ResolverConfig) -> dict:
    """逐 anchor 的迁移记录。截断**只在这里**发生，且只影响可读性。"""
    limit = config.max_reported_candidates
    full = list(outcome.candidate_anchor_ids)
    return {
        "anchorId": anchor_id,
        "status": outcome.status.value,
        "candidateAnchorIds": full[:limit],
        "candidateBasis": outcome.basis.value,
        "candidatesTruncated": len(full) > limit,
    }


def _migration_payload(
    status: MigrationStatus,
    outcomes: list[dict],
    *,
    sha: str,
    parser_fp: str,
    config: ResolverConfig,
) -> dict:
    return {
        "status": status.value,
        "anchorOutcomes": outcomes,
        "sourceSha256": sha,
        "parserFingerprint": parser_fp,
        "anchorResolverFingerprint": resolver_fingerprint(config),
    }


def _fresh_entry(
    declaration: SourceLabelDeclaration,
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
) -> dict:
    """为一条尚未进入 lock 的声明建立首个 confirmed。"""
    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    resolved = [by_id[a] for a in declaration.anchor_ids if a in by_id]
    if len(resolved) != len(declaration.anchor_ids):
        raise LockError(
            f"source label {declaration.label} 引用了当前 Book Package 中不存在的 anchorId"
        )
    if len(set(declaration.anchor_ids)) != len(declaration.anchor_ids):
        raise LockError(
            f"source label {declaration.label} 重复引用了同一个 anchorId；"
            f"anchorOutcomes 逐 anchor 对应，重复项会让对应关系无法成立"
        )
    if not _span_is_contiguous(resolved, anchors):
        raise LockError(
            f"source label {declaration.label} 的 anchorIds 必须同章、顺序正确且连续"
        )
    # 首次确认同样要过 quoteHint 交叉校验——错误或空的引文不该被固化成 confirmed
    if not _quote_hint_matches(declaration, resolved):
        raise LockError(
            f"source label {declaration.label} 的 quoteHint 不是所引用范围内的连续原文摘录"
        )

    return {
        "confirmed": _confirmed_payload(
            [_as_confirmed(a) for a in resolved], source_sha256, parser_fingerprint
        ),
        "migration": _migration_payload(
            MigrationStatus.UNCHANGED,
            [
                {
                    "anchorId": anchor.anchor_id,
                    "status": MigrationStatus.UNCHANGED.value,
                    "candidateAnchorIds": [anchor.anchor_id],
                    "candidateBasis": CandidateBasis.EXACT_HASH.value,
                    "candidatesTruncated": False,
                }
                for anchor in resolved
            ],
            sha=source_sha256,
            parser_fp=parser_fingerprint,
            config=config,
        ),
    }


def _index_declarations(
    declarations: list[SourceLabelDeclaration],
) -> dict[str, SourceLabelDeclaration]:
    """按 label 建索引，重复 label 显式报错。

    字典推导会让后一条静默覆盖前一条：source label 是稳定身份，
    悄悄丢掉一条声明意味着某个来源在产物里指向了别人的锚点。
    """
    indexed: dict[str, SourceLabelDeclaration] = {}
    for declaration in declarations:
        if declaration.label in indexed:
            raise LockError(f"source label 重复声明：{declaration.label}")
        indexed[declaration.label] = declaration
    return indexed


def create_lock(
    declarations: list[SourceLabelDeclaration],
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
) -> dict:
    return {
        label: _fresh_entry(
            declaration,
            anchors,
            source_sha256=source_sha256,
            parser_fingerprint=parser_fingerprint,
            config=config,
        )
        for label, declaration in _index_declarations(declarations).items()
    }


def migrate_lock(
    previous: dict,
    declarations: list[SourceLabelDeclaration],
    anchors: tuple[Anchor, ...],
    *,
    source_sha256: str,
    parser_fingerprint: str,
    config: ResolverConfig,
) -> dict:
    declared = _index_declarations(declarations)
    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    lock: dict[str, dict] = {}

    # 遍历**声明**而不是旧 lock：只遍历旧 lock 会让本次新增的 source label 直接消失
    for label, declaration in declared.items():
        entry = previous.get(label)

        if entry is None:
            lock[label] = _fresh_entry(
                declaration,
                anchors,
                source_sha256=source_sha256,
                parser_fingerprint=parser_fingerprint,
                config=config,
            )
            continue

        confirmed_anchors = [
            ConfirmedAnchor(
                anchor_id=item["anchorId"],
                text_hash=item["textHash"],
                previous_hash=item["previousHash"],
                next_hash=item["nextHash"],
            )
            for item in entry["confirmed"]["anchors"]
        ]

        outcomes = [migrate_anchor(item, anchors, config) for item in confirmed_anchors]
        worst = max(
            (outcome.status for outcome in outcomes),
            key=lambda status: _SEVERITY[status],
            default=MigrationStatus.MISSING,
        )
        promoted = [item for outcome in outcomes for item in (outcome.promoted_anchors or ())]

        # quoteHint 交叉校验用**完整**解析结果，不用被截断的诊断字段。
        # 校验失败时必须把**每条** outcome 一并降级——只改 span 级 status 会让
        # "span status == 最严重 outcome" 这条不变量失效，产出违反自身 schema 的 lock。
        if worst not in ISOLATED_STATUSES:
            resolved = [by_id[a.anchor_id] for a in promoted if a.anchor_id in by_id]
            mismatch_basis = (
                CandidateBasis.SPAN_STRUCTURE_MISMATCH
                if not _span_is_contiguous(resolved, anchors)
                else (
                    CandidateBasis.QUOTE_HINT_MISMATCH
                    if not _quote_hint_matches(declaration, resolved)
                    else None
                )
            )
            if mismatch_basis is not None:
                worst = MigrationStatus.AMBIGUOUS
                outcomes = [
                    MigrationOutcome(
                        status=MigrationStatus.AMBIGUOUS,
                        candidate_anchor_ids=outcome.candidate_anchor_ids,
                        basis=mismatch_basis,
                        promoted_anchors=None,
                    )
                    for outcome in outcomes
                ]
                promoted = []

        payload_outcomes = [
            _outcome_payload(confirmed.anchor_id, outcome, config)
            for confirmed, outcome in zip(confirmed_anchors, outcomes, strict=True)
        ]

        # 隔离：confirmed 原样保留，只记录本次尝试
        new_confirmed = (
            entry["confirmed"]
            if worst in ISOLATED_STATUSES
            else _confirmed_payload(promoted, source_sha256, parser_fingerprint)
        )

        lock[label] = {
            "confirmed": new_confirmed,
            "migration": _migration_payload(
                worst,
                payload_outcomes,
                sha=source_sha256,
                parser_fp=parser_fingerprint,
                config=config,
            ),
        }

    return lock


def read_lock(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_lock(path: Path, lock: dict) -> None:
    """原子写入。

    lock 是唯一不可重建的状态文件——直接覆盖时进程被打断会留下半截 JSON，
    而它一旦损坏，所有 source label 的跨版本连续性就断了。
    同目录临时文件 → flush → fsync → os.replace()。
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
    )
    try:
        with handle:
            handle.write(dumps_file(lock))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(handle.name, path)
    except BaseException:
        Path(handle.name).unlink(missing_ok=True)
        raise
```

- [ ] **Step 4: 实现来源解析器 `resolver/resolve.py`**

Gate 0 的判据 3 是「随机抽查的 anchorId 可以返回正确原文」。断言 anchor 自己带非空文本
只是自证；必须存在一条 **source label → anchorIds → 段落 → 原文** 的独立解析路径。

`parser/books_to_kg/resolver/resolve.py`:

```python
"""从 lock 与 Book Package 解析出一条来源的实际原文。

纯函数、无 I/O：调用方负责把 lock 和 Book Package 读进来。
这是 UI「查看本章」与 Agent `resolve` 命令共同的语义内核（CLI 接线属于 P0-D1）。
"""

from __future__ import annotations

from dataclasses import dataclass

from books_to_kg.anchors import Anchor


class SourceUnresolvedError(RuntimeError):
    """来源当前不可解析。调用方必须显式处理，不能退回段落序号猜测。"""


@dataclass(frozen=True)
class ResolvedSource:
    label: str
    chapter_key: str
    chapter_title: str
    anchor_ids: tuple[str, ...]
    paragraphs: tuple[str, ...]

    @property
    def text(self) -> str:
        return "\n\n".join(self.paragraphs)


def resolve_source(
    label: str,
    lock: dict,
    anchors: tuple[Anchor, ...],
    chapter_titles: dict[str, str],
) -> ResolvedSource:
    entry = lock.get(label)
    if entry is None:
        raise SourceUnresolvedError(f"lock 中没有 source label：{label}")

    status = entry["migration"]["status"]
    if status in {"changed", "ambiguous", "missing"}:
        raise SourceUnresolvedError(
            f"source label {label} 处于 {status}，需要 Agent 回读确认后才能解析"
        )

    by_id = {anchor.anchor_id: anchor for anchor in anchors}
    anchor_ids = tuple(item["anchorId"] for item in entry["confirmed"]["anchors"])
    missing = [a for a in anchor_ids if a not in by_id]
    if missing:
        raise SourceUnresolvedError(f"source label {label} 引用了不存在的 anchorId：{missing}")

    resolved = [by_id[a] for a in anchor_ids]
    chapters = {anchor.chapter_key for anchor in resolved}
    if len(chapters) != 1:
        raise SourceUnresolvedError(f"source label {label} 的锚点跨越多个章节")
    chapter_key = resolved[0].chapter_key

    return ResolvedSource(
        label=label,
        chapter_key=chapter_key,
        chapter_title=chapter_titles.get(chapter_key, ""),
        anchor_ids=anchor_ids,
        paragraphs=tuple(anchor.text for anchor in resolved),
    )
```

追加到 `parser/tests/test_resolver_lock.py`：

```python
def test_resolve_source_returns_the_actual_paragraphs():
    from books_to_kg.resolver.resolve import resolve_source

    anchors = _build("第一段正文。", "第二段正文。", "第三段正文。")
    lock = _create(anchors, [_declaration(anchors, end=2)])
    resolved = resolve_source("deadlock", lock, anchors, {"ch01": "第一章"})

    assert resolved.anchor_ids == (anchors[0].anchor_id, anchors[1].anchor_id)
    assert resolved.paragraphs == ("第一段正文。", "第二段正文。")
    assert resolved.chapter_title == "第一章"
    assert "第三段正文。" not in resolved.text


def test_resolve_source_refuses_isolated_labels():
    from books_to_kg.resolver.resolve import SourceUnresolvedError, resolve_source

    before = _build("前面的一段。", "原始内容。", "后面的一段。")
    lock = _create(before, [_declaration(before, start=1)])
    after = _build("前面的一段。", "改写后的内容。", "后面的一段。")
    migrated = migrate_lock(
        lock, [_declaration(before, start=1)], after, source_sha256=NEW_SHA,
        parser_fingerprint=NEW_FP, config=DEFAULT_RESOLVER_CONFIG,
    )
    with pytest.raises(SourceUnresolvedError, match="changed"):
        resolve_source("deadlock", migrated, after, {"ch01": "第一章"})
```

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest tests/test_resolver_lock.py -v`
Expected: 24 passed。

- [ ] **Step 6: 把 lock 也纳入跨语言 golden**

Task 14 只钉住了 Book Package，没有钉住 lock——于是 Python 写出的 lock 只被 Python 自己
读过。夹具里那些 `sha256:old` 之类的占位串就是这么活下来的：它们根本不是 hex，Zod 的
`sha256Schema` 一眼就能拒绝，只是从来没人让它看一眼。

`parser/tests/generate_golden.py` 追加：

```python
LOCK_NAME = "anchors.lock.json"


def generate_lock(target: Path, tmp_dir: Path) -> None:
    """golden lock：交给 TS 侧的 anchorsLockSchema 解析，钉住跨语言 lock 合同。"""
    from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
    from books_to_kg.resolver.lock import SourceLabelDeclaration, create_lock, write_lock

    result = parse_epub(build_source(tmp_dir), book_key="contract-book", config=GOLDEN_CONFIG)
    declarations = [
        SourceLabelDeclaration(
            label="contract-span",
            anchor_ids=tuple(a.anchor_id for a in result.anchors[:2]),
            quote_hint=result.anchors[0].text[:20],
        )
    ]
    write_lock(
        target / LOCK_NAME,
        create_lock(
            declarations,
            result.anchors,
            source_sha256=result.source_sha256,
            parser_fingerprint=result.parser_fingerprint,
            config=DEFAULT_RESOLVER_CONFIG,
        ),
    )
```

`__main__` 里在 `generate(...)` 之后加一行 `generate_lock(GOLDEN_DIR, Path(tmp))`，
并重新生成：

```bash
uv run --directory parser python tests/generate_golden.py
```

`parser/tests/test_contract_golden.py` 追加：

```python
def test_lock_golden_is_committed_and_reproducible(tmp_path):
    from tests.generate_golden import LOCK_NAME, generate_lock

    regenerated = tmp_path / "pkg"
    regenerated.mkdir()
    generate_lock(regenerated, tmp_path)
    assert (regenerated / LOCK_NAME).read_bytes() == (GOLDEN_DIR / LOCK_NAME).read_bytes()
```

`packages/schema/src/book-package-contract.test.ts` 的 import 加上 `anchorsLockSchema`，
并追加：

```ts
  it("the python-written lock satisfies the typescript lock contract", () => {
    const lock = anchorsLockSchema.parse(readJson("anchors.lock.json"));
    const entry = lock["contract-span"]!;
    expect(entry.migration.status).toBe("unchanged");
    // 两个锚点、两条 outcome：跨字段不变量在真实产物上也成立
    expect(entry.migration.anchorOutcomes.map((o) => o.anchorId)).toEqual(
      entry.confirmed.anchors.map((a) => a.anchorId),
    );
    // Python 写出的 hash 必须是真 hash，不是占位串
    for (const anchor of entry.confirmed.anchors) {
      expect(anchor.textHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    }
  });
```

- [ ] **Step 7: 运行两侧测试**

Run: `uv run --directory parser pytest && npm test`
Expected: 全部通过。

- [ ] **Step 8: 提交**

```bash
git add parser/books_to_kg/resolver/lock.py parser/books_to_kg/resolver/resolve.py \
        parser/tests/test_resolver_lock.py parser/tests/generate_golden.py \
        fixtures/book-package/contract/anchors.lock.json \
        packages/schema/src/book-package-contract.test.ts
git commit -m "feat(resolver): read, write and migrate anchors lock files"
```

---

## Task 20：Gate 0 —— 两本样书端到端

样书在 `data/books/`，已被 `.gitignore` 排除且受版权保护。测试在缺书时自动跳过，CI 不依赖它们。

**Files:**
- Create: `parser/tests/test_gate0.py`

- [ ] **Step 1: 写 Gate 0 测试**

```python
"""Gate 0：两本真实样书端到端。

样书不在版本控制内（受版权保护，见 copyright-and-source-boundaries.md §2.1）。
缺书时整个模块跳过，CI 不依赖它们。本地跑：
    uv run --directory parser pytest tests/test_gate0.py -v -s
"""

import json
from pathlib import Path

import pytest

from books_to_kg.anchors import ParagraphInput, build_anchors
from books_to_kg.canonical import dumps_file
from books_to_kg.config import DEFAULT_PARSER_CONFIG
from books_to_kg.eligibility import EligibilityVerdict, evaluate_eligibility
from books_to_kg.package_writer import (
    anchors_payload,
    chapters_payload,
    paragraphs_payload,
    write_book_package,
)
from books_to_kg.pipeline import parse_epub, with_verdict
from books_to_kg.resolver.config import DEFAULT_RESOLVER_CONFIG
from books_to_kg.resolver.lock import SourceLabelDeclaration, create_lock, migrate_lock

BOOKS_DIR = Path(__file__).resolve().parents[2] / "data" / "books"
SAMPLES = [("advantage", "优势谈判.epub"), ("harvard", "哈佛商学院谈判课.epub")]

pytestmark = pytest.mark.skipif(
    not all((BOOKS_DIR / filename).is_file() for _, filename in SAMPLES),
    reason="样书不在版本控制内；把 EPUB 放进 data/books/ 后本地运行",
)


@pytest.fixture(scope="module", params=SAMPLES, ids=[key for key, _ in SAMPLES])
def parsed(request):
    book_key, filename = request.param
    result = parse_epub(BOOKS_DIR / filename, book_key=book_key, config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(result, DEFAULT_PARSER_CONFIG)
    return with_verdict(result, verdict.status, verdict.reason), verdict


def test_sample_book_reaches_ready(parsed):
    result, verdict = parsed
    assert verdict.status == "ready", f"{result.book_key} 未达 ready：{verdict.failures}"


def _pick_migratable_anchor(anchors) -> int:
    """挑一个满足迁移前提的段落，而不是写死下标。

    要求：本段 textHash 在全书唯一，两侧邻居存在、同 spine document、且各自 hash 也唯一。
    固定用 anchors[10] 的话，样书排版稍变命中重复文本就会让整组迁移断言无故失败。
    """
    counts: dict[str, int] = {}
    for anchor in anchors:
        counts[anchor.text_hash] = counts.get(anchor.text_hash, 0) + 1

    for index in range(1, len(anchors) - 1):
        current, before, after = anchors[index], anchors[index - 1], anchors[index + 1]
        if before.spine_href != current.spine_href or after.spine_href != current.spine_href:
            continue
        if all(counts[a.text_hash] == 1 for a in (current, before, after)):
            return index
    raise AssertionError("样书中找不到 textHash 与两侧邻居均唯一的段落")


def _source_of(book_key: str) -> Path:
    return BOOKS_DIR / next(name for key, name in SAMPLES if key == book_key)


def test_core_files_are_byte_identical_across_runs(parsed, tmp_path):
    result, _ = parsed
    first, second = tmp_path / "a", tmp_path / "b"
    write_book_package(first, result)

    rerun = parse_epub(_source_of(result.book_key), book_key=result.book_key, config=DEFAULT_PARSER_CONFIG)
    verdict = evaluate_eligibility(rerun, DEFAULT_PARSER_CONFIG)
    write_book_package(second, with_verdict(rerun, verdict.status, verdict.reason))

    for name in ("chapters.json", "paragraphs.jsonl", "anchors.json"):
        assert (first / name).read_bytes() == (second / name).read_bytes(), name


def test_no_anchor_id_collisions(parsed):
    result, _ = parsed
    ids = [anchor.anchor_id for anchor in result.anchors]
    assert len(ids) == len(set(ids))


def test_every_chapter_has_paragraphs(parsed):
    result, _ = parsed
    with_paragraphs = {anchor.chapter_key for anchor in result.anchors}
    assert {chapter.chapter_key for chapter in result.chapters} <= with_paragraphs


def test_every_linear_document_is_accounted_for(parsed):
    """规格 §8.2：所有 linear spine document 必须被解析、排除或归入未编目。"""
    result, _ = parsed
    covered = {href for chapter in result.chapters for href in chapter.hrefs}
    excluded = set(result.excluded_hrefs)
    expected = set(result.linear_spine_hrefs)
    assert covered.isdisjoint(excluded)
    assert covered | excluded == expected
    assert len(expected) == result.linear_spine_count


def test_spot_checked_source_labels_resolve_back_to_the_real_text(parsed):
    """Gate 0 判据 3：走完整链路 source label → anchorIds → 段落 → 原文。

    只断言 anchor 自带非空文本是自证；必须经由 lock 和独立的 resolver 取回原文，
    并用一段真实存在的引文验证内容确实对得上。
    """
    from books_to_kg.resolver.resolve import resolve_source

    result, _ = parsed
    chapter_titles = {chapter.chapter_key: chapter.title for chapter in result.chapters}
    step = max(1, len(result.anchors) // 10)
    sampled = result.anchors[::step][:10]

    declarations = [
        SourceLabelDeclaration(
            label=f"sample-{index}",
            anchor_ids=(anchor.anchor_id,),
            # 取真实原文的前 20 字作为引文——首次确认会做交叉校验，写错就建不出 lock
            quote_hint=anchor.text[:20],
        )
        for index, anchor in enumerate(sampled)
    ]
    lock = create_lock(
        declarations, result.anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )

    for declaration, anchor in zip(declarations, sampled, strict=True):
        resolved = resolve_source(declaration.label, lock, result.anchors, chapter_titles)
        assert resolved.anchor_ids == (anchor.anchor_id,)
        assert resolved.text == anchor.text
        assert resolved.chapter_key == anchor.chapter_key
        assert resolved.chapter_title == chapter_titles[anchor.chapter_key]
        assert declaration.quote_hint in resolved.text


def test_gate0_pins_real_chapter_titles(parsed):
    """章节归一化一旦回退到"按深度判定"，这些标题会消失——固定几个真实标题防回归。"""
    result, _ = parsed
    titles = {chapter.title for chapter in result.chapters}
    expected = {
        "advantage": {"第1节 狮子大开口", "第10节 遇到僵局时怎么办"},
        "harvard": {"第一章 架构之力"},
    }[result.book_key]
    missing = expected - titles
    assert not missing, f"缺少真实章节：{missing}；当前共 {len(titles)} 章"


#: 改写后的书用一个占位 sourceSha256——必须是合法的 64 位 hex，
#: 否则 lock 过不了 §8.2 的 hash 合同（TS 侧 sha256Schema 会直接拒绝）。
MUTATED_SHA = f"sha256:{'f0' * 32}"


def test_all_five_migration_statuses_on_real_content(parsed):
    """Gate 0 判据 2：测试 source label 可解析、可迁移，五种状态全覆盖。"""
    result, _ = parsed
    anchors = result.anchors
    assert len(anchors) > 20

    target_index = _pick_migratable_anchor(anchors)
    target = anchors[target_index].anchor_id

    declarations = [
        SourceLabelDeclaration(
            label="span-b",
            anchor_ids=(target,),
            quote_hint=anchors[target_index].text[:30],
        ),
    ]
    lock = create_lock(
        declarations,
        anchors,
        source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint,
        config=DEFAULT_RESOLVER_CONFIG,
    )
    assert all(entry["migration"]["status"] == "unchanged" for entry in lock.values())
    baseline_confirmed = lock["span-b"]["confirmed"]

    def _rebuild(mutate):
        """按 mutate 改写段落文本后重建锚点；返回 None 表示删除该段。"""
        rebuilt = []
        for anchor in anchors:
            text = mutate(anchor)
            if text is None:
                continue
            rebuilt.append(
                ParagraphInput(
                    spine_href=anchor.spine_href, chapter_key=anchor.chapter_key, text=text
                )
            )
        return build_anchors(tuple(rebuilt))

    # unchanged：原样迁移
    same = migrate_lock(
        lock, declarations, anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert same["span-b"]["migration"]["status"] == "unchanged"

    # moved：同样的文字换一个 spine document
    moved_anchors = build_anchors(
        tuple(
            ParagraphInput(spine_href="text/relocated.xhtml", chapter_key=a.chapter_key, text=a.text)
            for a in anchors
        )
    )
    moved = migrate_lock(
        lock, declarations, moved_anchors, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert moved["span-b"]["migration"]["status"] == "moved"
    # 精确命中可自动提升，confirmed 应指向新地址
    assert moved["span-b"]["confirmed"]["anchors"][0]["anchorId"] != baseline_confirmed["anchors"][0]["anchorId"]

    # changed：目标段落被改写，两侧邻居幸存且间隙恰好一段
    edited = _rebuild(lambda a: (a.text + "（补充说明）") if a.anchor_id == target else a.text)
    changed = migrate_lock(
        lock, declarations, edited, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert changed["span-b"]["migration"]["status"] == "changed"
    assert changed["span-b"]["migration"]["anchorOutcomes"][0]["candidateBasis"] == (
        "between_surviving_neighbours"
    )
    # 隔离状态：confirmed 必须一字未动
    assert changed["span-b"]["confirmed"] == baseline_confirmed

    # missing：目标段落被整段删除，两侧邻居因此直接相邻，间隙为零
    deleted = _rebuild(lambda a: None if a.anchor_id == target else a.text)
    missing = migrate_lock(
        lock, declarations, deleted, source_sha256=MUTATED_SHA,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert missing["span-b"]["migration"]["status"] == "missing"
    assert missing["span-b"]["migration"]["anchorOutcomes"][0]["candidateAnchorIds"] == []
    assert missing["span-b"]["confirmed"] == baseline_confirmed

    # ambiguous：quoteHint 交叉校验失败
    lying = [
        SourceLabelDeclaration(
            label="span-b", anchor_ids=(target,), quote_hint="这句话不在原文中出现过"
        )
    ]
    ambiguous = migrate_lock(
        lock, lying, anchors, source_sha256=result.source_sha256,
        parser_fingerprint=result.parser_fingerprint, config=DEFAULT_RESOLVER_CONFIG,
    )
    assert ambiguous["span-b"]["migration"]["status"] == "ambiguous"
    assert ambiguous["span-b"]["confirmed"] == baseline_confirmed


def test_report_the_real_numbers(parsed, capsys):
    """把实际数字打出来，方便和规格 §8.1 生成确认里的估算对账。"""
    result, verdict = parsed
    with capsys.disabled():
        print(
            f"\n{result.book_key}: {len(result.chapters)} 章 · {len(result.anchors)} 段"
            f" · {sum(len(a.text) for a in result.anchors)} 字 · {verdict.status}"
        )
```

- [ ] **Step 2: 本地运行 Gate 0**

Run: `uv run --directory parser pytest tests/test_gate0.py -v -s`
Expected: 两本书各 9 条全部通过，并打印真实章节数、段落数与字数。

若 `test_sample_book_reaches_ready` 失败，失败信息会列出具体不合格项——按项修 Parser 或
调 `ParserConfig` 阈值，**不要**为了让测试变绿而放宽 `min_nav_coverage_ratio`。

- [ ] **Step 3: 提交**

```bash
git add parser/tests/test_gate0.py
git commit -m "test(parser): add gate 0 end-to-end checks against sample books"
```

---

## 阶段验收

```bash
uv run --directory parser pytest -v
```

Expected: 全部通过；无样书时 `test_gate0.py` 跳过。

```bash
npm test
```

Expected: 全部通过，含 Task 14 的跨语言合同测试与 Task 15 扩展后的 lock schema 测试。

```bash
uv run --directory parser books-to-knowledge-graph analyze \
  "../data/books/优势谈判.epub" "../data/books/哈佛商学院谈判课.epub" --out ../compiled
```

Expected: 两本书均输出 `ready`，并打印 `byte-identical=True`。

显式传两个文件路径，不传 `../data/books`——那个目录下还放着十余本别的书，整目录跑既慢
又会让"两本书均 ready"这条判据无从成立。路径带中文和引号，在 fish 下同样可以直接粘贴。

```bash
git status --short
```

Expected: 无 `compiled/`、`data/` 条目。

**Gate 0 判据对照：**

| 判据 | 由谁保证 |
|---|---|
| 三个核心文件重复运行逐字节一致 | Task 11 的单元测试 + Task 20 的真书测试 + `analyze` 每次自动复跑 |
| 测试 source label 五种迁移状态全覆盖 | Task 16–19 的单元测试 + Task 20 在真实内容上复现 |
| 随机抽查 anchorId 返回正确章节与段落 | Task 20 的抽样测试 |
| 两本书达到 `paragraph` + `ready` | Task 20 |

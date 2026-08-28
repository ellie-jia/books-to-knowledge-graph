# Multi-format Source Ingestion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `book-to-skill` 的多格式读取能力改造成当前项目可确定性复跑、可逐段定位、可进入完整 Collection workflow 的结构感知 Parser，第一批正式支持 EPUB、文本/Markdown、HTML、DOCX 与带文本层的 PDF。

**Architecture:** 不把 `book-to-skill` 作为运行时依赖，也不接收它的合并 `full_text.txt`。在现有 Python Parser 内增加 format adapter registry；每个 adapter 只把不可信源文件转换为带稳定 `documentRef` 和物理位置的结构块，章节归一化、Unicode 规范化、paragraph anchors、Book Package、资格判定和 workflow 仍由本项目统一拥有。解析后端由格式与显式 parser profile 唯一决定并进入 fingerprint，禁止根据本机安装情况静默换后端。

**Tech Stack:** Python 3.12、`uv`、标准库 ZIP/XML/HTMLParser、pinned `pypdf`、TypeScript 5、Zod、Vitest、pytest；Docling、Calibre 与 OCR 作为后续 capability tier，不进入第一批默认安装。

---

## 0. 已核实的起点与范围

### `book-to-skill` 实际做法

| 格式 | 当前读取链 | 直接移植结论 |
|---|---|---|
| EPUB | ebooklib/BeautifulSoup → stdlib ZIP/HTML | 当前项目已有更严格 EPUB Parser；只复用遗漏的安全/清理测试 |
| PDF 文本 | `pdftotext -layout` → pypdf → pdfminer.six | 不复制环境驱动 fallback；第一批固定为一个 pinned Python backend |
| PDF technical | Docling，table structure 开，OCR 关；失败后回文本链 | 后续显式 profile，不能伪称支持扫描 PDF |
| DOCX | python-docx → stdlib ZIP/XML | 采用并强化 stdlib ZIP/XML 路线，保持正文/表格真实顺序 |
| HTML | trafilatura → BeautifulSoup → stdlib HTMLParser | 不复制环境驱动的三级链；trafilatura 的正文/样板启发式只作为 fixture 参考，第一批使用固定 stdlib backend |
| TXT/MD/RST/AsciiDoc | 内建解码 | 复用解码与标题识别思路，产出真实章节边界而非章节数量 |
| RTF | striprtf → regex cleanup | 第二批；不采用有损 regex fallback 作为 ready backend |
| MOBI/AZW/AZW3 | Calibre `ebook-convert`，无 fallback | 第二批外部工具 capability，版本必须入 fingerprint |

`book-to-skill` 最终把成功来源合并进一个 `full_text.txt`，单文件失败时会跳过；它没有章节边界合同、逐段 anchor、页码/DOM/Word block 来源位置。缺依赖时还存在由交互确认、参数或环境变量显式启用的运行时 pip 安装路径；它不是无条件安装，但这条路径本身不符合本项目的 locked `uv` 运行环境。这些行为均不得复制。

### 第一批正式支持

- `epub`
- `text`：`.txt .text .md .markdown .rst .adoc .asciidoc`
- `html`：`.html .htm .xhtml`
- `docx`
- `pdf_text`：有可提取文本层的 PDF

以下只在本计划末尾建立清晰的 blocked reason 与 follow-up 边界，不宣称 ready：

- 扫描图片 PDF：`ocr_required`
- 复杂版式/公式/跨栏 PDF：`layout_profile_required`
- RTF：`format_not_enabled`
- MOBI/AZW/AZW3：`external_converter_required`

### 关键产品决策

1. 同一个 Collection 可以包含不同格式、不同 parser descriptor 的书。
2. Parser fingerprint 是逐书、逐格式事实；Collection source manifest 不再要求所有书共享一个 fingerprint。
3. 后端 fallback 不得隐式发生。换 backend 就是换 parser profile，必须得到不同 fingerprint 并触发 rebuild。
4. 用户仍只需要说“把这个目录里的书做成 Collection”；代码自动识别格式。只有文件不合格或需要高成本 capability 时才需要 Agent 解释并询问。
5. 用户确认后的输入清单 fail-closed：任何一本确认书籍解析失败，run 不得静默跳过后继续发布。
6. 现有 EPUB 结果必须在 schema cutover 后做一次受控 rebuild；旧 Book Map/curation 通过 anchor migration 处理，不能用脚本覆盖 authority。
7. `curationProfile` 只指 `quick | standard | deep` 的语义策展预算；`parserProfile` 只指标识确定性解析后端的格式配置，例如 `pdf-text-v1`。普通用户无需选择 parser profile，二者不得在 Schema、Skill 或用户说明中简称为同一个 `profile`。
8. v3 Book Package 与旧 SourceManifest 只允许由 workflow 的受限 legacy authority reader 读取，用于形成迁移输入；Parser candidate、publication candidate 和最终 authority 一律只接受 v4/新版 SourceManifest，不能把双版本兼容扩散到正常发布读取路径。
9. 所有格式共享确定性 metadata fallback：title 依次取显式 metadata、首个文档标题、文件名 stem；author 缺失时写 `Unknown`；language 缺失或非法时写 BCP 47 的 `und`。fallback 规则版本进入 parser descriptor。
10. PDF 页码、DOCX block、HTML block、text line range 等安全物理位置由 Compiler 从已验证 anchors 投影进 portable `SourceSpan.display.physicalLocation`；绝对路径、DOM 原文和 mutable source 路径不得进入 dist。
11. 不可信格式必须在读取前后同时受预算约束。source bytes、archive/object/page count、单页与总提取字符、Parser wall-clock timeout 均进入格式配置和 fingerprint；超限产生稳定 blocked reason，不能先无限消耗资源再做资格判断。

### Task 1: 冻结多格式产品合同与真实 fixture

**Files:**

- Modify: `docs/product/product-spec.md`
- Create: `packages/compiler/src/p1d-product-contract.test.ts`
- Create: `parser/tests/fixtures/multiformat/README.md`
- Create: `parser/tests/fixtures/multiformat/ready/structured-book.epub`
- Create: `parser/tests/fixtures/multiformat/ready/plain-book.md`
- Create: `parser/tests/fixtures/multiformat/ready/structured-book.html`
- Create: `parser/tests/fixtures/multiformat/ready/structured-book.docx`
- Create: `parser/tests/fixtures/multiformat/ready/text-layer-book.pdf`
- Create: `parser/tests/fixtures/multiformat/blocked/image-only-book.pdf`
- Create: `parser/tests/fixtures/multiformat/expected-structure.json`
- Create: `parser/tests/fixtures/build_multiformat_fixtures.py`
- Modify: `parser/tests/test_vendor.py`
- Modify: `THIRD-PARTY-NOTICES.md`

- [ ] **Step 1: 写产品规格失败测试**

在 `packages/compiler/src/p1d-product-contract.test.ts` 断言规格明确包含：第一批格式、逐书 parser descriptor、无静默 fallback、OCR 不支持边界、确认输入 fail-closed、legacy authority 单向迁移边界、metadata fallback、解析资源预算、portable physical location、MIT attribution 与真实 Agent acceptance。

Run:

```fish
npm test -- --run packages/compiler/src/p1d-product-contract.test.ts
```

Expected: FAIL，因为规格仍写着 V1 只有 EPUB。

- [ ] **Step 2: 构造最小但真实的格式 fixture**

每个 ready fixture 固定为三章，并同时超过正式默认资格门槛：至少 50 个段落、至少 20,000 个正文字符、每章至少 1 段；不得在 E2E 中注入降低门槛的 test config。内容包含中文标题、重复段落、表格、HTML entity、DOCX heading style、PDF outline、跨页段落以及 image-only PDF。生成脚本只用于审查 fixture；生成后的二进制文件提交进仓库，测试不得在运行时依赖 LibreOffice、Word 或网络。

`expected-structure.json` 必须记录每个 fixture 的：

- `sourceFormat`
- 标题/作者/语言
- 章节标题顺序
- 段落文本顺序
- 对应页码、Word block index、DOM block index 或 line range
- image-only PDF 的 `ocr_required`
- 显式 metadata、缺失 metadata 与非法 language 三种输入的统一 fallback 结果
- `paragraphCount >= 50` 与 `bodyCharacterCount >= 20_000` 的审计计数

- [ ] **Step 3: 修订产品规格**

更新 §8.1、§8.2、P1-D、验收清单和当前产品决策；明确 `book-to-skill` 提供读取层参考，本项目拥有结构、锚点、资格和发布合同。规格同时写明 v3/旧 SourceManifest 的单向迁移读取边界、metadata fallback、PDF/归档资源预算、physical location 的 portable 投影，以及“代码 E2E 通过后仍需真实 Agent acceptance”。P1-D 只将“多格式结构感知解析层”和“paragraph-level 新格式入库”两项标为本计划范围；搜索索引、自动候选连接、大图折叠等其余 P1-D 条目保持未完成。引用 [Gate 7 正式验收记录](../../acceptance/2026-08-08-gate-7.md)，说明 Decision 99 的真实非谈判 Agent 策展前置已经满足，而不是用单元测试存在性推断。

- [ ] **Step 4: 更新第三方归属**

在 `THIRD-PARTY-NOTICES.md` 列出将改造的来源范围：format sniff、DOCX XML 安全、HTML/text extraction、PDF adapter tests。保留现有 `licenses/book-to-skill-LICENSE.md`，不得重复创建另一份 license。

- [ ] **Step 5: 验证并提交**

```fish
npm test -- --run packages/compiler/src/p1d-product-contract.test.ts
uv run --directory parser pytest tests/test_vendor.py -q
```

Expected: PASS.

```fish
git add docs/product/product-spec.md packages/compiler/src/p1d-product-contract.test.ts parser/tests/fixtures/multiformat parser/tests/test_vendor.py THIRD-PARTY-NOTICES.md
git commit -m "docs: define deterministic multi-format ingestion contract"
```

### Task 2: 建立 format adapter registry，并保持 EPUB 逐字节不变

**Files:**

- Create: `parser/books_to_kg/formats/__init__.py`
- Create: `parser/books_to_kg/formats/protocol.py`
- Create: `parser/books_to_kg/formats/registry.py`
- Create: `parser/books_to_kg/formats/epub.py`
- Create: `parser/books_to_kg/source_blocks.py`
- Modify: `parser/books_to_kg/pipeline.py`
- Modify: `parser/books_to_kg/anchors.py`
- Modify: `parser/books_to_kg/config.py`
- Modify: `parser/tests/test_pipeline.py`
- Create: `parser/tests/test_format_registry.py`
- Create: `parser/tests/test_epub_adapter_parity.py`

- [ ] **Step 1: 写 registry 和 parity 测试**

定义内部合同：

```python
@dataclass(frozen=True)
class SourcePosition:
    kind: str
    payload: dict[str, str | int]

@dataclass(frozen=True)
class SourceBlock:
    document_ref: str
    text: str
    position: SourcePosition

@dataclass(frozen=True)
class ExtractedDocument:
    source_format: str
    parser_profile: str
    title: str
    author: str
    language: str
    sections: tuple[ExtractedSection, ...]
    diagnostics: ExtractionDiagnostics
```

`document_ref` 是 anchor 身份的一部分，必须是格式内稳定的逻辑坐标：EPUB 使用规范化 href，PDF 使用 `page/000001`，DOCX 使用 `word/document.xml`，HTML/text 使用单一文档 ref。`source_format` 与 `parser_profile` 都必须进入同一 parser descriptor canonical payload；Book Manifest 的两个字段必须与 descriptor 逐字段一致，不能由调用方在 descriptor 外另行填写。

共同 metadata normalizer 固定为 `metadata-fallback-v1`：title 依次取显式 metadata、第一条 section heading、文件名 stem；author 缺失或空白写 `Unknown`；language 只有在规范化为合法 BCP 47 后才保留，否则写 `und`。normalizer 版本进入 format config，因此规则变化必然改变 fingerprint。

测试要求现有 EPUB fixture 通过新 registry 解析后，`chapters.json`、`anchors.json`、`paragraphs.jsonl` 与重构前 golden 逐字节一致。

Run:

```fish
uv run --directory parser pytest tests/test_format_registry.py tests/test_epub_adapter_parity.py -q
```

Expected: FAIL，模块尚不存在。

- [ ] **Step 2: 实现最小 registry**

registry 只根据经过验证的 source format 选择 adapter。禁止 `try backend A; import 失败就换 B`。未知格式返回结构化 `unsupported_format`。

- [ ] **Step 3: 把现有 EPUB pipeline 包成 adapter**

不重写 EPUB container/nav/interval 实现；adapter 只把现有结果投影到共同内部合同。`parse_epub()` 暂时保留为兼容调用并委托新 `parse_source()`。

- [ ] **Step 4: 验证 EPUB parity**

```fish
uv run --directory parser pytest tests/test_pipeline.py tests/test_epub_adapter_parity.py tests/test_gate0.py -q
```

Expected: PASS，golden 无变化。

- [ ] **Step 5: 提交**

```fish
git add parser/books_to_kg/formats parser/books_to_kg/source_blocks.py parser/books_to_kg/pipeline.py parser/books_to_kg/anchors.py parser/books_to_kg/config.py parser/tests
git commit -m "refactor(parser): route EPUB through a format adapter registry"
```

### Task 3: 原子切换 Book Package v4 的跨格式来源坐标

**Files:**

- Modify: `parser/books_to_kg/anchors.py`
- Modify: `parser/books_to_kg/config.py`
- Modify: `parser/books_to_kg/package_writer.py`
- Modify: `parser/books_to_kg/report.py`
- Modify: `parser/books_to_kg/curation/book_package.py`
- Modify: `parser/books_to_kg/curation/source_hints.py`
- Modify: `parser/books_to_kg/resolver/match.py`
- Modify: `parser/books_to_kg/resolver/lock.py`
- Modify: `packages/schema/src/book-package.ts`
- Modify: `packages/schema/src/book-package.test.ts`
- Modify: `packages/schema/src/book-package-contract.test.ts`
- Modify: `packages/compiler/src/validate-book-package.ts`
- Modify: `packages/compiler/src/validate-book-package.test.ts`
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Create: `packages/compiler/src/workflow/legacy-book-package-v3.ts`
- Create: `packages/compiler/src/workflow/legacy-book-package-v3.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `parser/tests/test_config.py`
- Modify: `parser/tests/test_package_writer.py`
- Modify: `parser/tests/test_pipeline.py`
- Modify: `parser/tests/test_anchors.py`
- Modify: `parser/tests/test_resolver_match.py`
- Modify: `parser/tests/test_resolver_lock.py`
- Modify: `parser/tests/test_source_hints.py`
- Modify: `parser/tests/test_gate0.py`
- Modify: `packages/compiler/src/agent-curation/test-support.ts`
- Modify: `packages/compiler/src/chapter-analysis/chunk-plan.test.ts`
- Modify: `packages/compiler/src/chapter-analysis/reuse.test.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/load-chapter-digests.test.ts`
- Modify: `packages/compiler/src/curation/lock-book.test.ts`
- Modify: `packages/compiler/src/emit-local-sources.ts`
- Modify: `packages/compiler/src/fingerprint.ts`
- Modify: `packages/compiler/src/fingerprint.test.ts`
- Modify: `packages/compiler/src/identity-ledger.ts`
- Modify: `packages/compiler/src/publication/gate-2c.test.ts`
- Modify: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/skill/scale-fixture.test-support.ts`
- Rename: `packages/compiler/src/test-support/refresh-book-package-v3-fixtures.ts` → `packages/compiler/src/test-support/refresh-book-package-v4-fixtures.ts`
- Rename: `packages/compiler/src/test-support/refresh-book-package-v3-fixtures.test.ts` → `packages/compiler/src/test-support/refresh-book-package-v4-fixtures.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/chapter-coverage.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/prepare-anchor-locks.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `fixtures/book-package/contract/anchors.json`
- Modify: `fixtures/book-package/contract/manifest.json`
- Modify: `fixtures/book-package/fractional-exponent/anchors.json`
- Modify: `fixtures/book-package/fractional-exponent/manifest.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-alpha/anchors.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-alpha/manifest.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-beta/anchors.json`
- Modify: `fixtures/ui/minimal/compiled/books/fixture-beta/manifest.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-alpha/anchors.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-alpha/manifest.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-beta/anchors.json`
- Modify: `fixtures/ui/publication/compiled/books/publication-beta/manifest.json`
- Modify: `fixtures/ui/views/compiled/books/views-alpha/anchors.json`
- Modify: `fixtures/ui/views/compiled/books/views-alpha/manifest.json`
- Modify: `fixtures/ui/views/compiled/books/views-beta/anchors.json`
- Modify: `fixtures/ui/views/compiled/books/views-beta/manifest.json`

- [ ] **Step 1: 写 v4 Schema 测试**

Book Manifest 新增：

```ts
sourceFormat: "epub" | "pdf" | "docx" | "html" | "text" | "rtf" | "calibre_ebook"
parserProfile: string
```

Anchor record 将 EPUB 专属的 `spineHref` 替换为：

```ts
documentRef: string
sourcePosition:
  | { kind: "epub"; href: string; fragment: string | null }
  | { kind: "pdf"; pageNumber: number; blockIndex: number }
  | { kind: "docx"; part: "word/document.xml"; blockIndex: number; tableCell: string | null }
  | { kind: "html"; blockIndex: number; domPath: string }
  | { kind: "text"; lineStart: number; lineEnd: number }
```

`anchorId = sha256(documentRef + NUL + textHash + NUL + occurrenceIndex)`；TypeScript validator 必须重算同一公式。`sourcePosition` 不进入 anchorId，允许同一逻辑文档内物理 block index 因无关结构调整而迁移。

Parser descriptor 改成 common fields + `sourceFormat` + `parserProfile` + strict `formatConfig` discriminated union；依赖版本（例如 pypdf）必须进入 descriptor。`sourceFormat` 与 `parserProfile` 都是 `parserDescriptorFingerprint()` canonical payload 的必填成员；`bookManifestSchema.superRefine()` 必须断言 manifest 与 descriptor 的这两个字段逐项相等。删除 EPUB-only config 对非 EPUB 的强制字段。

Run:

```fish
npm test -- --run packages/schema/src/book-package.test.ts packages/schema/src/book-package-contract.test.ts packages/compiler/src/validate-book-package.test.ts
```

Expected: FAIL。

- [ ] **Step 2: 写 legacy v3 authority reader 的失败测试**

`legacy-book-package-v3.test.ts` 使用当前仓库真实 v3 manifest/anchors 形状，断言 reader 只返回迁移所需的只读 `LegacyBookAuthorityIdentity`：`bookKey`、`sourceSha256`、旧 parser descriptor/fingerprint、派生的 `sourceFormat="epub"`、`parserProfile="epub-v3-legacy"`，以及把 EPUB `spineHref` 解释为旧 `documentRef` 所需的 anchor migration 输入。它必须拒绝 v2、未知字段、非 EPUB v3、bookKey/目录不一致和 workspace 外路径；不得返回可直接写入 publication candidate 的 `BookManifest`。

- [ ] **Step 3: 原子升级正常 writer/reader/validator**

将 `BOOK_PACKAGE_SCHEMA_VERSION` 升至 4。正常 Parser output、candidate loader、publication validator 不加入 v3/v4 union；任何 synthetic fixture 都必须写完整 `sourcePosition`，不得用 `as never` 绕过。仅 `build-coordinator.ts` 在识别既有 active book 身份时调用 `readLegacyBookAuthorityIdentity()`；一旦开始解析候选，所有读取立即回到严格 v4 Schema。legacy reader 是单向迁移入口，不导出给 publication/build-candidate 模块。

Python 内部的 `ParagraphInput.spine_href`、`Anchor.spine_href` 和 Resolver 同文档比较统一改成 `document_ref`。`read_book_package()` 从 v4 `documentRef` 构造 Anchor；EPUB container/nav 模块中确实表示 EPUB spine 的 `spine_href`、`linear_spine_hrefs` 保留，不得机械改名。

- [ ] **Step 4: 复跑 Python/TypeScript 合同与 Resolver golden**

```fish
uv run --directory parser pytest tests/test_contract_golden.py tests/test_package_writer.py tests/test_curation_book_package.py tests/test_anchors.py tests/test_resolver_match.py tests/test_resolver_lock.py tests/test_source_hints.py tests/test_gate0.py -q
npm test -- --run packages/schema/src/book-package-contract.test.ts packages/compiler/src/validate-book-package.test.ts packages/compiler/src/workflow/legacy-book-package-v3.test.ts packages/compiler/src/workflow/build-coordinator.test.ts
```

Expected: PASS。

- [ ] **Step 5: 全仓扫描遗漏并逐项分类**

```fish
rg -n 'spineHref|spine_href|bookPackageSchemaVersion|BOOK_PACKAGE_SCHEMA_VERSION' parser packages fixtures
```

Expected: `spineHref` 只允许出现在 legacy migration reader、旧版 rejection fixture 或明确表示 EPUB on-disk 字段的代码；`spine_href` 只允许保留在 EPUB container/nav 内部，不得再出现在通用 Anchor/Resolver。所有 `BOOK_PACKAGE_SCHEMA_VERSION` 与 `bookPackageSchemaVersion` 命中都必须逐项确认：正常 writer/fixture 是 v4，唯一 v3 命中属于 legacy reader/test，包括 `assert BOOK_PACKAGE_SCHEMA_VERSION == 3` 这种双等号测试也必须被扫描发现。

- [ ] **Step 6: 提交**

```fish
git add parser packages/schema packages/compiler fixtures
git commit -m "feat(schema): add format-neutral Book Package source locations"
```

### Task 4: 实现 text、Markdown、HTML 结构适配器

**Files:**

- Create: `parser/books_to_kg/formats/text.py`
- Create: `parser/books_to_kg/formats/html.py`
- Create: `parser/books_to_kg/structure/headings.py`
- Create: `parser/books_to_kg/structure/sections.py`
- Modify: `parser/books_to_kg/formats/registry.py`
- Modify: `parser/books_to_kg/vendor/sanitize.py`
- Create: `parser/tests/test_text_adapter.py`
- Create: `parser/tests/test_html_adapter.py`
- Create: `parser/tests/test_heading_boundaries.py`

- [ ] **Step 1: 写失败测试**

覆盖 ATX、Setext/RST、AsciiDoc、HTML h1–h6，以及上游已经支持的中文、泰文、韩文、波斯文、罗马数字标题；同时覆盖正文中的“第 3 章提到”假阳性、code fence 内标题、编号列表项、重复标题和无标题文档。先把 `book-to-skill` 对应测试样本移植为带预期 boundary offset 的 fixture，再改造 regex；不得只复制表达式而遗漏其正文长度中位数、去重和列表排除规则。另用同一正文分别测试完整 metadata、缺 author/language、非法 language，期望严格得到显式值、`Unknown` 与 `und`。

无标题文档允许形成一个 `ch01`，标题按 `metadata-fallback-v1` 使用显式 metadata、首个文档标题或文件名 stem；这只是导航 section，不声称作者定义了章节。报告写 `structureSource=single_document`。

Run:

```fish
uv run --directory parser pytest tests/test_text_adapter.py tests/test_html_adapter.py tests/test_heading_boundaries.py -q
```

Expected: FAIL。

- [ ] **Step 2: 改造而非复制章节计数**

可从 `book-to-skill/utils.py` 的多语言标题 regex 改造，但输出必须是 boundary records，不是 `chapters_detected` 数量。相关文件头保留 MIT attribution。

HTML 只接受明确编码或 UTF-8；解码失败不得 `errors=replace`。过滤 script/style/noscript，保留标题和 block 顺序，`domPath` 只用于审计显示，不成为 anchor identity。

- [ ] **Step 3: 验证确定性与安全**

同一源连续解析两次核心文件逐字节相同；zero-width/tag Unicode 计数进入 report；原始源 bytes 不被修改。

- [ ] **Step 4: 提交**

```fish
git add parser/books_to_kg/formats parser/books_to_kg/structure parser/books_to_kg/vendor/sanitize.py parser/tests
git commit -m "feat(parser): add structured text and HTML adapters"
```

### Task 5: 实现 DOCX 结构适配器

**Files:**

- Create: `parser/books_to_kg/formats/docx.py`
- Modify: `parser/books_to_kg/formats/registry.py`
- Create: `parser/tests/test_docx_adapter.py`
- Create: `parser/tests/test_docx_security.py`

- [ ] **Step 1: 写失败测试**

测试真实 fixture 的：heading styles、正文与表格交错顺序、合并单元格、content controls、缺失 metadata、非法 language、ZIP path traversal、压缩炸弹上限、DTD/ENTITY、损坏 XML。缺失 author/language 必须精确得到 `Unknown`/`und`，不能由本机 locale 猜测。

- [ ] **Step 2: 实现固定 stdlib ZIP/XML backend**

第一版不需要 `python-docx` 运行时依赖。直接解析：

- `docProps/core.xml` metadata
- `word/styles.xml` heading style 映射
- `word/document.xml` body 顺序
- paragraph 与 table row blocks

复用并强化 `book-to-skill` 的 DTD/entity 拒绝逻辑，但同时应用当前 EPUB 的 archive entry、单 entry bytes、总解压 bytes、压缩比和路径 containment 上限。

- [ ] **Step 3: fingerprint 与 report**

`extractionBackend=stdlib-zipfile-elementtree-docx-v1`；DOCX format config 进入 parser descriptor。不得因为本机装了 python-docx 就改变输出。

- [ ] **Step 4: 提交**

```fish
git add parser/books_to_kg/formats/docx.py parser/books_to_kg/formats/registry.py parser/tests
git commit -m "feat(parser): add deterministic DOCX structure extraction"
```

### Task 6: 实现带文本层 PDF 的逐页适配器

**Files:**

- Create: `parser/books_to_kg/formats/pdf.py`
- Modify: `parser/books_to_kg/formats/registry.py`
- Modify: `parser/books_to_kg/config.py`
- Modify: `parser/pyproject.toml`
- Modify: `parser/uv.lock`
- Modify: `packages/compiler/src/workflow/parser-worker.ts`
- Modify: `packages/compiler/src/workflow/parser-worker.test.ts`
- Modify: `THIRD-PARTY-NOTICES.md`
- Create: `licenses/pypdf-LICENSE.md`
- Create: `parser/tests/test_pdf_adapter.py`
- Create: `parser/tests/test_pdf_security.py`
- Create: `parser/tests/test_pdf_eligibility.py`

- [ ] **Step 1: 写失败测试**

覆盖：页序、PDF outline 映射、无 outline 单文档 fallback、重复页眉页脚诊断、加密 PDF、损坏 xref、超 source bytes、超 trailer `/Size` 对象预算、超页数、超单页/总提取字符、空文本层、同页重复段落、两次解析逐字节一致。`parser-worker.test.ts` 增加一个挂起的 Parser child fixture，断言达到 wall-clock timeout 后 child 被终止、run 返回稳定 `parser_timeout`、没有 Book Package 或 authority 写入。

Run:

```fish
uv run --directory parser pytest tests/test_pdf_adapter.py tests/test_pdf_security.py tests/test_pdf_eligibility.py -q
npm test -- --run packages/compiler/src/workflow/parser-worker.test.ts
```

Expected: FAIL。

- [ ] **Step 2: 锁定单一 backend 与许可证**

在 `parser/pyproject.toml` 加 pinned-compatible `pypdf` 依赖并由 `uv lock --directory parser` 更新 lock。生产解析不得调用 `pdftotext`、pdfminer 或 Docling 作为静默 fallback。把 lock 中实际解析到的 pypdf 版本、许可证和项目来源写入 `THIRD-PARTY-NOTICES.md`，并保存对应许可证全文到 `licenses/pypdf-LICENSE.md`。

- [ ] **Step 3: 实现逐页结构**

- `documentRef=page/000001`
- 每个 paragraph 保留 `pageNumber` 与 page-local `blockIndex`
- outline 可解析时形成章节边界
- 无 outline 时使用一个 `single_document` section，不凭字体启发式伪造作者章节
- 页眉页脚只先报告重复模式，不自动删除；自动删除会改变引文，必须另立带 fixture 的产品决策
- metadata 使用共同 `metadata-fallback-v1`，不得从 PDF reader 所在机器的 locale 推断语言
- 在构造 `PdfReader` 前检查 `max_source_bytes`；读取 trailer 后、抽取页面前检查 `max_pdf_indirect_objects` 与 `max_pdf_pages`；每页抽取后立即检查 `max_extracted_characters_per_page` 和 `max_extracted_characters_total`
- 上述预算与 `parser_timeout_seconds` 都进入 `pdf-text-v1` format config 和 parser fingerprint；Compiler 的 parser worker timeout 必须读取同一 capability 值并增加固定的 shutdown grace，不另设隐式默认

- [ ] **Step 4: 区分失败原因**

- 有页面但几乎无文本：`unsupportedReason=ocr_required`
- 文本存在但顺序/覆盖质量不足：`degraded`, `layout_profile_required`
- 密码/权限阻止读取：`unsupported`, `protected_content`
- 解析损坏：`unsupported`, `malformed_source`
- 任一确定性容量预算超限：`unsupported`, `resource_limit_exceeded`
- 外层 Parser worker 超时：run blocked, `parser_timeout`

- [ ] **Step 5: 提交**

```fish
git add parser/books_to_kg/formats/pdf.py parser/books_to_kg/formats/registry.py parser/books_to_kg/config.py parser/pyproject.toml parser/uv.lock parser/tests packages/compiler/src/workflow/parser-worker.ts packages/compiler/src/workflow/parser-worker.test.ts THIRD-PARTY-NOTICES.md licenses/pypdf-LICENSE.md
git commit -m "feat(parser): add source-addressable PDF text extraction"
```

### Task 7: 泛化资格判定、报告与扫描器

**Files:**

- Modify: `parser/books_to_kg/eligibility.py`
- Modify: `parser/books_to_kg/report.py`
- Modify: `parser/books_to_kg/input_scanner.py`
- Modify: `parser/books_to_kg/cli.py`
- Modify: `packages/compiler/src/publication/source-snapshot.ts`
- Modify: `fixtures/workflow/source-scan-cases.json`
- Modify: `parser/tests/test_eligibility.py`
- Modify: `parser/tests/test_input_scanner.py`
- Modify: `packages/compiler/src/publication/source-snapshot.test.ts`

- [ ] **Step 1: 拆分 common 与 format-specific eligibility**

common gate 检查：非空章节、每章段落、最小段落/字符、anchor 唯一、逐字节复跑。EPUB 继续检查 nav/spine 覆盖；PDF 检查页面文本覆盖与空页比例；DOCX/HTML/text 检查结构块覆盖。

- [ ] **Step 2: 扩展报告**

`parse-report.json` 增加 `sourceFormat`、`parserProfile`、`structureSource`、`physicalUnitCount`、格式诊断。EPUB-only 字段移动到 `formatDiagnostics.epub`，PDF 字段放 `formatDiagnostics.pdf`。

- [ ] **Step 3: 开放第一批 eligible formats**

Python 与 TypeScript 扫描器必须使用相同集合：EPUB、PDF、DOCX、HTML、text family。RTF/MOBI/AZW 继续被识别但标为 `unsupported_format`。

不要只按 suffix 宣布 ready；suffix 只控制 candidate，Parser 还必须校验 magic/container。扩展名与 magic 冲突时 fail-closed。

- [ ] **Step 4: mixed batch fail-closed**

`analyze` 可以为每本写独立 report，但只要确认候选中任一本不是 ready，整个命令返回非零，且 workflow 不得进入 generation confirmation。不得沿用 `book-to-skill` 的“跳过坏文件继续”。

- [ ] **Step 5: 验证跨语言扫描一致性**

```fish
uv run --directory parser pytest tests/test_input_scanner.py tests/test_eligibility.py -q
npm test -- --run packages/compiler/src/publication/source-snapshot.test.ts
```

Expected: PASS。

- [ ] **Step 6: 提交**

```fish
git add parser packages/compiler/src/publication/source-snapshot.ts packages/compiler/src/publication/source-snapshot.test.ts fixtures/workflow/source-scan-cases.json
git commit -m "feat(workflow): admit ready multi-format source candidates"
```

### Task 8: 让 workflow 按格式判断 Parser 身份并展示解析事实

**Files:**

- Modify: `parser/books_to_kg/cli.py`
- Create: `parser/books_to_kg/capabilities.py`
- Modify: `packages/schema/src/generation-request.ts`
- Modify: `packages/schema/src/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/parser-worker.ts`
- Modify: `packages/compiler/src/workflow/parser-worker.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/change-set.ts`
- Modify: `packages/compiler/src/workflow/change-set.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request-cli.ts`
- Modify: `packages/compiler/src/workflow/generation-confirmation-shown.ts`
- Modify: `packages/compiler/src/workflow/generation-confirmation-shown.test.ts`
- Modify: `packages/compiler/src/workflow/generation-decision-writer.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request-cli.test.ts`
- Modify: `packages/compiler/src/workflow/presentation-store.test.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/agent-curation/test-support.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [ ] **Step 1: 新增结构化 capabilities 命令**

```fish
uv run --directory parser books-to-knowledge-graph parser-capabilities --json
```

输出每个格式/profile 的 `available`、完整 schema-parsed parser descriptor、blocked reason 和 `parserTimeoutSeconds`。`sourceFormat`、`parserProfile`、backend、format config 与 dependency versions 都来自 descriptor 本身，`parserFingerprint` 由同一对象重算；不得输出可与 descriptor 独立漂移的平行字符串。该命令只检查 locked runtime，不安装任何东西、不询问用户。

- [ ] **Step 2: 把逐书 descriptor drift 接入 change-set**

当前 `reuse_active` 用一个全局 `getCurrentParserFingerprint()` 比所有书，而 `prepareUpdate()` 没有把 Parser identity 交给 `classifyChanges()`。在 Task 9 的 SourceManifest v2 尚未落地前，`prepareUpdate()` 先用 authority SourceManifest 的 `file.bookKey` 关联对应 active Book identity：v4 读严格 Book Manifest，v3 只读 Task 3 的 `LegacyBookAuthorityIdentity`。随后按该 identity 的 `sourceFormat + parserProfile` 查询 capability descriptor，重算并比较 fingerprint，得到 code-point 排序且唯一的 `descriptorDriftBookKeys`。Task 9 上线 v2 后，再额外断言 SourceManifest file 与 Book Manifest identity 逐字段一致，不改变这条比较算法。

`ClassifyChangesOptions` 增加 `descriptorDriftBookKeys`：它只把对应书的 unchanged/renamed 项提升为 `rebuild-required`、`reason="descriptor_drift"`；Book Package schema 或 anchor resolver 这类全局 identity drift 仍可走 collection-wide `toolchainDrift`。

`change-set.test.ts` 必须覆盖 EPUB + PDF 混合集合：只改变 `pdf-text-v1` fingerprint 时只有 PDF 书进入 `rebuildRequired`，EPUB 仍在 `unchanged`；改变 Book Package schema 时两本都 rebuild；capability 缺失时对应书 fail-closed，不退化为 reuse。`update-coordinator.test.ts` 断言这些 keys 进入 request/input snapshot 和最终确认，不能由 Agent 自报。

- [ ] **Step 3: confirmation 展示格式**

`candidateBookSummarySchema` 增加 `sourceFormat`、`parserProfile`、`physicalUnitCount` 与 `structureSource`。用户看到的最终确认应显示“PDF · 218 页 · 24 章 · 1,430 段”，但 Agent 仍只依据结构化对象推进。第一次展示 `parserProfile` 时必须标注“解析器配置，与 quick/standard/deep 策展 profile 无关”；正常 ready 文件不要求用户选择它。

- [ ] **Step 4: 混合目录 E2E 到确认边界**

使用 EPUB + PDF + DOCX + Markdown fixture build，断言四本都出现在同一 generation presentation；加入 image-only PDF 时 run 保持未确认且给出 `ocr_required`，其余书不得被静默留下继续。

- [ ] **Step 5: 完成 strict Schema consumer inventory 并回归**

先运行并保存命中清单：

```fish
rg -l 'candidateBookSummarySchema|candidateBooks:' packages/schema/src packages/compiler/src | sort
```

逐项更新全部 constructor、writer、parser、fixture 和 presentation test；特别包含 `generation-confirmation-shown.test.ts`、`generation-decision-writer.test.ts`、`generation-request-cli.test.ts`、`presentation-store.test.ts`、`guide-recuration.ts/.test.ts`、`agent-curation/test-support.ts` 与 `compile/cli.test.ts`。当次 commit 必须全绿：

```fish
npm test -- --run packages/schema/src/generation-request.test.ts packages/compiler/src/workflow/change-set.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/generation-request-cli.test.ts packages/compiler/src/workflow/presentation-store.test.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/parser-worker.test.ts packages/compiler/src/compile/cli.test.ts
npm run typecheck
```

Expected: PASS；consumer inventory 的每个命中要么已更新，要么有注释证明只读取类型、不构造 strict 对象。

- [ ] **Step 6: 提交**

```fish
git add parser packages/schema/src/generation-request* packages/compiler/src/workflow packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/agent-curation/test-support.ts
git commit -m "feat(workflow): bind parser identity and confirmation to source format"
```

### Task 9: 允许 mixed parser descriptors 进入发布与来源回读

**Files:**

- Modify: `packages/schema/src/publication-source-manifest.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Modify: `packages/schema/src/runtime.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/gate-2c.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/publication/overlay.ts`
- Modify: `packages/compiler/src/publication/publish.ts`
- Modify: `packages/compiler/src/publication/publish.test.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/assert-partitions.ts`
- Modify: `packages/compiler/src/assert-partitions.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Create: `packages/compiler/src/workflow/legacy-source-manifest.ts`
- Create: `packages/compiler/src/workflow/legacy-source-manifest.test.ts`
- Modify: `packages/compiler/src/workflow/locate-collection.ts`
- Modify: `packages/compiler/src/workflow/locate-collection.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/candidate-seed.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/emit-local-sources.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/schema/src/local-source.ts`
- Modify: `packages/schema/src/source-display.ts`
- Modify: `packages/schema/src/source.ts`
- Modify: `packages/schema/src/source.test.ts`
- Modify: `packages/compiler/src/source-resolution/test-support.ts`
- Modify: `packages/web/src/pages/SourceBrowserPage.tsx`
- Modify: `packages/web/src/pages/SourceBrowserPage.test.tsx`
- Modify: `packages/web/src/components/SourceQuoteItem.tsx`
- Modify: `packages/web/src/components/SourceQuoteItem.test.tsx`
- Modify: `packages/web/src/i18n/locales/en-US/knowledge.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/knowledge.json`
- Modify: `packages/web/src/i18n/runtime.test.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/src/book-map/BookThemeReading.test.tsx`
- Modify: `packages/web/src/book-map/BookThemeReading.tsx`
- Modify: `packages/web/src/book-map/book-map-model.test.ts`
- Modify: `packages/web/src/book-map/book-map-model.ts`
- Modify: `packages/web/src/components/ChapterDigest.test.tsx`
- Modify: `packages/web/src/components/ChapterDigest.tsx`
- Modify: `packages/web/src/components/NodeDetails.test.tsx`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/e1-accessibility.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/explore/panorama-inspector-model.test.ts`
- Modify: `packages/web/src/explore/view-guide-model.test.ts`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`

- [ ] **Step 1: 写 mixed descriptor 失败测试**

当前 `source-manifest.ts::assertUniformParserDescriptor()` 会拒绝 EPUB + PDF。新测试要求同一 Collection 的两本书可分别携带自己的 parser fingerprint；每个 source file 必须与对应 Book Manifest 精确绑定。`legacy-source-manifest.test.ts` 另用当前仓库旧 SourceManifest 的真实形状证明：无 schemaVersion、顶层单一 parser 字段的 authority 可被严格识别为 legacy EPUB inventory，但同样的旧形状不能通过新版 `publicationSourceManifestSchema` 或写进 candidate。

- [ ] **Step 2: 升级 publication source manifest**

移除 collection-level `parserVersion/parserConfigHash/parserFingerprint` 单值，改为每个 `files[]` 项携带：

- `format`（来自 Book Manifest `sourceFormat`，不再从扩展名猜）
- `parserProfile`
- `parserFingerprint`
- `parserDescriptorHash`

manifest 增加 `schemaVersion: 2`。`anchorResolverFingerprint` 仍是 collection-level，因为当前 resolver 算法统一。

`legacy-source-manifest.ts` 定义独立 strict legacy schema，并只导出 `readAuthoritySourceInventoryForUpdate()`：先解析 v2，失败后只接受完全符合旧合同的无版本 manifest，把每个 file 归一化为 `sourceFormat="epub"`、`parserProfile="epub-v3-legacy"` 和旧顶层 fingerprint，再标记 `requiresSchemaMigration=true`。`locate-collection.ts` 的省略输入 update 使用该归一化 inventory；publication candidate、overlay、build-candidate 和最终 validator 仍只接受 v2。未知字段、mixed legacy format 或旧 manifest 缺 parser identity 必须 fail-closed。

- [ ] **Step 3: local-sources 显示物理位置**

`localSourceChapterSchema` 的 paragraph 增加只读 `sourcePosition`，由 `emit-local-sources.ts` 从同一 anchorId 对应的已验证 Anchor 复制。`sourceDisplaySchema` 增加 required nullable `physicalLocation` discriminated union：PDF 为 `pageStart/pageEnd`，DOCX/HTML 为 `blockStart/blockEnd`，text 为 `lineStart/lineEnd`，EPUB 为 `null`。`emit-dist-data.ts::buildSourceSpans()` 从 span 的全部 anchors 求确定性最小/最大范围并拒绝 mixed-kind span；不得从文件名、章节标题或 mutable local-source 反推。

`SourceQuoteItem` 与 `SourceBrowserPage` 只读取 portable display/local chapter snapshot：PDF 显示“第 18 页”或“第 18–19 页”，DOCX/HTML/text 使用对应本地化标签；机器绝对路径、DOM path 和 source relative path 均不进入 `SourceSpan`。中英文 i18n key 与 runtime test 同步更新。

- [ ] **Step 4: 防止 mechanical source manifest 回退猜格式**

`workflow-publication.ts::inferFormat()` 与 `publication/publish.ts::inferFormat()` 全部删除。生产 workflow 和 fixture publication 都必须从 schema-parsed Book Manifest 的 `sourceFormat` 建立 source manifest，并校验每本书的 historical descriptor；不允许 fixture 路径继续从文件扩展名猜格式。

- [ ] **Step 5: 验证**

先完成两个 strict Schema 的 consumer inventory：

```fish
rg -l 'publicationSourceManifestSchema|source-manifest.json|parserConfigHash.*parserFingerprint' packages/schema/src packages/compiler/src | sort
rg -l 'sourceDisplaySchema|paragraphStart|physicalLocation' packages/schema/src packages/compiler/src packages/web/src | sort
```

清单中每个 writer、fixture 和 parse 点必须迁移；至少覆盖 `build-candidate.test.ts`、`overlay.test.ts`、`validate-outputs.test.ts`、`locate-collection.test.ts`、`handoff.test.ts`、`guide-recuration.test.ts` 与 `update-coordinator.test.ts`，不得等 Task 10 才集中修 strict fixture。

```fish
npm test -- --run packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/publish.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/workflow/legacy-source-manifest.test.ts packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/emit-dist-data.test.ts packages/schema/src/publication.test.ts packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/components/SourceQuoteItem.test.tsx packages/web/src/i18n/runtime.test.ts
npm run typecheck
```

Expected: PASS。

- [ ] **Step 6: 提交**

```fish
git add packages/schema packages/compiler/src/publication packages/compiler/src/assert-partitions.ts packages/compiler/src/assert-partitions.test.ts packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/source-resolution/test-support.ts packages/compiler/src/workflow/legacy-source-manifest.ts packages/compiler/src/workflow/legacy-source-manifest.test.ts packages/compiler/src/workflow/locate-collection.ts packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/candidate-seed.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/emit-local-sources.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/web
git commit -m "feat(publication): preserve per-book parser provenance across formats"
```

### Task 10: 完整 mixed-format publication E2E 与 Skill 入口更新

**Files:**

- Create: `packages/compiler/src/workflow/multi-format-publication.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `.agents/skills/curate-book-collection/SKILL.md`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Modify: `README.md`

- [ ] **Step 1: 真实发布 E2E**

从包含 EPUB、PDF、DOCX、HTML、Markdown 的 `parser/tests/fixtures/multiformat/ready/` 开始，走真实：scan → book keys → parse → generation confirmation → curation fixture → candidate validation → publication transaction。使用正式默认资格配置，不覆盖 `min_paragraph_count=50` 或 `min_body_character_count=20_000`。断言：

- 五种源都在最终 Collection；
- Book Package 都通过一致性和 anchor 重算；
- source manifest 有五个逐书 descriptor；
- local-sources 可按章节读取且 PDF paragraph 带页码；
- dist、local-sources、Skill 同一次发布；
- 删除 `progress.json` 或伪造格式字段不能绕过最终 Gate；
- 任一本源在确认后变化，run stale 且 authority 不变。

- [ ] **Step 2: 更新 Skill 自然语言入口**

description 从 “1–N EPUB books” 改为 “1–N supported book/document files”。Agent 收到“把这个目录里的书做成 Collection”时直接跑扫描与 workflow，不要求用户知道格式、profile 或 Parser 名称。

遇到 `ocr_required`、`layout_profile_required`、`external_converter_required` 时只解释当前文件为何不能进入，不自动安装依赖，不擅自丢弃文件。Skill 文档必须始终写全 `curationProfile` 与 `parserProfile`：前者控制语义策展预算，后者是代码确定的解析器身份；不得让用户误以为选择 deep 会切换 PDF backend。

- [ ] **Step 3: Skill 校验**

```fish
uv run /Users/yijing/.codex/skills/.system/skill-creator/scripts/quick_validate.py .agents/skills/curate-book-collection
```

Expected: `Skill is valid!`

- [ ] **Step 4: 全量回归**

```fish
uv sync --directory parser --locked
uv run --directory parser pytest -q
npm test
npm run typecheck
npm run lint
npm run build
git diff --check
```

Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```fish
git add packages/compiler/src/workflow .agents/skills/curate-book-collection README.md
git commit -m "test: cover end-to-end mixed-format Collection publication"
```

### Task 11: 验证 closure-lock 迁移并受控重建现有 EPUB authority

**Files:**

- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Create: `packages/compiler/src/workflow/legacy-v3-authority.test-support.ts`
- Modify: `packages/compiler/src/agent-curation/connection-validation.test.ts`
- Create: `docs/runbooks/book-package-v4-rebuild.md`

- [ ] **Step 1: 写真实 v3 authority 到 v4 publication 的迁移回归**

`legacy-v3-authority.test-support.ts` 写出当前旧合同的完整 on-disk workspace：两个 Book Package v3（manifest、chapters、anchors、paragraphs）、无 schemaVersion 且使用顶层单一 parser 字段的 SourceManifest、两份 Book Map、connections、Collection 与可回放 closure lock。可复用 `buildRealEpub()` 生成与静态段落相符的真实 source bytes，并把实际 SHA 注入 legacy manifest；v3 manifest/anchors/source-manifest 形状必须是静态 legacy golden，不能调用当前 Parser 生成，否则会悄悄变成 v4。

`gate-4.test.ts` 从该 workspace 调用真实 `prepareUpdate()`，使用未变化的原 EPUB source bytes，断言 legacy readers 能形成 migration input、change-set 将两本书标为 schema/descriptor drift、当前 Parser 生成严格 v4 candidate，随后 `finalizeReadyRun()` 在 transaction 内发布 v4 Book Packages 与 SourceManifest v2。发布后用正常 `bookManifestSchema` 和 `publicationSourceManifestSchema` 解析 authority；再断言旧 v3/旧 SourceManifest 不能通过正常 candidate/publication loaders。任何迁移失败必须保持旧 authority 的逐文件 SHA 不变。

- [ ] **Step 2: 写 parser-drift + durable closure 的双分支回归**

在 `gate-4.test.ts` 复用真实 `bootstrapPublishedCollection()`、`resolveUpdateRunToReadyToPublish()`、`finalizeReadyRun()` 与 `readReadyToPublishRun()`，先发布一个带 `connection-closure.lock.json` 的两书 Collection，再触发 parser descriptor drift rebuild。不得新建只绕过 workflow 的测试 helper，也不能只调用 lock builder。

第一条测试保持两份候选 `book-map.yaml` 原始字节不变，在进入 `finalizeReadyRun()` 前读取 authority lock；发布后用 `connectionClosureLockSchema.parse()` 解析新 lock、用 `replayConnectionClosureLock()` 完整回放，并断言 `bookMapSha256`、`lockHash` 与发布前完全相等。这证明 Book Package v4 本身不会无条件使 Book Map SHA 失效。

第二条测试通过 `resolveUpdateRunToReadyToPublish({ onAwaitingCuration })` 改写其中一本候选 `book-map.yaml`。先移除本 run 的 current disposition receipt，调用 `finalizeReadyRun()`，断言因 closure/disposition freshness 失败、authority Book Map/Collection/lock 的 SHA 全部不变；再从同一个 `ready_to_publish` run 补齐与新候选集合绑定的正式 receipt，重试发布，断言新 lock 的 `sourceRunId` 等于本次 runId，且 `bookMapSha256` 精确等于最终 candidate Book Maps。`connection-validation.test.ts` 同时补一条较小的 replay 单测，证明旧 lock 对任一 Book Map SHA 变化都会 fail-closed。

Run:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-multiformat-uv-cache npm test -- --run packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/agent-curation/connection-validation.test.ts
```

Expected: v3→v4 migration、Book Map byte-identical 继承和 Book Map changed 重建三条路径全部 PASS；缺 current receipt 的攻击分支明确因 closure/disposition freshness 失败，authority 不变。

- [ ] **Step 3: 写可恢复迁移 runbook**

`docs/runbooks/book-package-v4-rebuild.md` 必须写明：legacy reader 只读边界、执行前 inventory 命令、逐 Collection update、每次确认点、closure lock 的 inherit/first-seal/reseal 三种结果、stale/isolation 停止条件、receipt 驱动的文件核对，以及不得直接编辑 `compiled/`/`curation/`。所有 shell 示例使用 fish 兼容命令。

- [ ] **Step 4: 提交迁移测试与 runbook**

```fish
git add packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/legacy-v3-authority.test-support.ts packages/compiler/src/agent-curation/connection-validation.test.ts docs/runbooks/book-package-v4-rebuild.md
git commit -m "test(workflow): cover parser drift closure-lock migration"
```

- [ ] **Step 5: 实施前盘点**

在原始 authority workspace 记录 clean tracked state、未跟踪来源清单、现有 Collection routes、Book Package v3 inventory 与现存 closure-lock inventory。计划编写时的基线是四本已提交书、两个正式 Collection、零份 durable closure lock，且没有未提交的 `curation/books/negotiation/`；执行时必须重新扫描，不能把这份基线当成永久事实。不得在实施 worktree 中复制或提交用户书籍。

- [ ] **Step 6: 合并代码后从 main 执行正式 update**

每个现存 Collection 通过 `curate-book-collection` workflow 触发 parser drift rebuild；让 anchor migration、connections disposition、closure-lock seal 与 publication transaction 正常工作。由于当前正式 authority 还没有 closure lock，第一次更新必须完成 connections stage 并产生当前 run receipt，不能把“authority lock 缺失”解释为可继承或可跳过。不得写一次性脚本直接改 `compiled/` 或 `curation/`。

- [ ] **Step 7: 验证旧 EPUB 语义未被无意改写**

比较章节数、段落数、anchor migration summary、Book Map facts、connection closure 与页面 source resolution。逐 Collection 重算 `bookMapSha256` 并与新 durable lock 精确相等；如果 Book Map 字节保持不变，记录 lock 是继承/replay 还是因旧 authority 无 lock 而首次 seal；如果字节改变，确认新 lock 的 `sourceRunId` 指向本次 run 且 dispositions 完整覆盖新候选。任何 isolation/stale 必须停下处理，不能批量确认。该步骤只更新本地 authority；不得把用户书籍、生成的 authority 或 `.work/` 作为实现 commit 的一部分。

### Task 12: 完成真实 Agent mixed-format acceptance

**Files:**

- Create: `docs/acceptance/2026-08-21-mixed-format-agent.md`
- Modify: `docs/product/product-spec.md`

- [ ] **Step 1: 建立一次性 acceptance worktree**

从已经完成 Task 11 代码合并、与 main 同一 commit 的 HEAD 建立 `/Users/yijing/projects/books-to-knowledge-graph/.worktrees/multiformat-agent-acceptance`，分支名 `codex/multiformat-agent-acceptance`。确认该 worktree 初始 clean；真实运行生成的 `compiled/`、`curation/`、Skill、`.work/` 与发布物只用于验收，不得 cherry-pick 回 main。

```fish
git worktree add -b codex/multiformat-agent-acceptance /Users/yijing/projects/books-to-knowledge-graph/.worktrees/multiformat-agent-acceptance HEAD
git -C /Users/yijing/projects/books-to-knowledge-graph/.worktrees/multiformat-agent-acceptance status --short
```

Expected: worktree 创建成功，初始 `status --short` 无输出。

- [ ] **Step 2: 用最简单自然语言启动真实 Agent**

在新 Agent session 中只发送下面一句，不补充格式、Parser、profile、bookKey 或 workflow 命令：

```text
把 /Users/yijing/projects/books-to-knowledge-graph/.worktrees/multiformat-agent-acceptance/parser/tests/fixtures/multiformat/ready 里的书做成一个 collection。
```

Agent 必须自动调用 `curate-book-collection`、扫描 EPUB/PDF/DOCX/HTML/Markdown，并在 generation 前询问 Collection 名称、Skill 位置以及最终发布确认。操作者只用自然语言回答名称/位置并批准；不得向 Agent提示内部 CLI。记录 session/task id、runId、requestHash、shownHash、每本书的 sourceFormat/parserProfile/章节/段落数和最终 publication receipt hash。

- [ ] **Step 3: 验证完整策展与来源回读**

从正式 publication receipt 和页面逐项确认：五本书都在同一个 Collection；每本均有真实 ChapterDigests、Book Map 与来源；跨书 connections/Views/Guides 通过最终 Gate；PDF 引用显示页码；DOCX/HTML/text 引用显示对应 block/line；打开来源读取的是同一次 publication snapshot。不得用 `curation fixture`、手写 completion 或直接复制测试产物替代 Agent 语义工作。

- [ ] **Step 4: 验证 blocked 格式 fail-closed**

在另一个全新 run 中只发送：

```text
把 /Users/yijing/projects/books-to-knowledge-graph/.worktrees/multiformat-agent-acceptance/parser/tests/fixtures/multiformat/blocked 里的书做成一个 collection。
```

image-only PDF 必须返回 `ocr_required` 并停在确认前；不得自动安装 OCR、切换 Docling、跳过文件或产生新的 authority Collection。

- [ ] **Step 5: 写验收记录并只提交文档**

`docs/acceptance/2026-08-21-mixed-format-agent.md` 记录环境 commit、两条原始 prompt、Agent 问答、结构化 run/receipt hashes、页面 URL 与逐条 PASS/FAIL；不得粘贴书籍正文或机器绝对 source path。全部 PASS 后，`product-spec.md` 才能把 P1-D 的多格式结构解析与 paragraph-level 入库两项标为完成并链接该验收记录，其余 P1-D 条目保持未完成。在 acceptance worktree 中只 stage 这两份文档，用 `git diff --cached --name-only` 断言暂存区恰好两个路径后提交：

```fish
git add docs/acceptance/2026-08-21-mixed-format-agent.md docs/product/product-spec.md
git diff --cached --name-only
git commit -m "docs: record mixed-format Agent acceptance"
```

Expected: 暂存清单只含 `docs/acceptance/2026-08-21-mixed-format-agent.md` 与 `docs/product/product-spec.md`，acceptance 文档全部 PASS。随后在 main workspace 执行：

```fish
git cherry-pick codex/multiformat-agent-acceptance
```

任何一项失败都阻止把 P1-D 多格式条目标为完成，也不得 cherry-pick acceptance branch。

## 后续 capability plans（不阻塞第一批）

### Technical PDF / Docling

只有在真实 fixture 证明普通 PDF adapter 对表格、跨栏或公式不可用时再做。Docling 必须是显式 `pdf-layout-v1` profile，固定 package/model 版本，记录模型资产 hash，remote transfer 前披露页面与成本。不得在 text profile 失败后静默切换。

### OCR PDF

扫描 PDF 需要独立计划：OCR engine/model/language packs、页面图像预算、准确率 fixture、坐标映射、隐私/remote execution、结果可复现性和用户确认。当前 `book-to-skill` 没有现成 OCR 能力可移植。

### RTF

采用 pinned `striprtf` 作为唯一 profile；不把 regex cleanup 当 ready backend。必须先有编码、嵌套 group、Unicode escape 与恶意 control-word fixture。

### MOBI/AZW/AZW3

Calibre `ebook-convert` 属于外部工具。只有精确版本能进入 fingerprint、临时目录安全、转换后两次核心输出一致、受保护内容 fail-closed 时才开放 eligible。转换产物只作临时中间层，不进入 authority。

## 最终验收标准

1. 用户只提供混合格式目录即可完成扫描；无需知道项目术语。
2. EPUB、PDF text、DOCX、HTML、text family 均生成 paragraph-level ready Book Package。
3. 任一段落都能回到格式相符的物理位置事实；PDF 至少能定位页码。
4. 同源 bytes + 同 parser fingerprint 两次生成的核心文件逐字节相同。
5. mixed-format Collection 不要求统一 parser descriptor，但每本书的历史 descriptor 都被 source manifest 与 publication candidate 绑定。
6. 缺依赖、扫描 PDF、复杂 PDF、损坏或受保护内容均 fail-closed，不静默换 backend、不静默跳书。
7. 不运行 pip；依赖只通过 `parser/pyproject.toml` 与 `parser/uv.lock` 管理。
8. Agent 负责语义策展；格式识别、抽取、章节/段落结构、锚点、资格、fingerprint 与最终发布校验全部由代码完成。
9. 真实 Agent 只收到“把这个目录里的书做成 Collection”的简单自然语言，也能完成 mixed-format 确认、策展、发布和来源打开；该结论由 `docs/acceptance/2026-08-21-mixed-format-agent.md` 证明，而不是由 fixture E2E 代替。

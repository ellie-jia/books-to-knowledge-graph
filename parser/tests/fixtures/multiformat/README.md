# 多格式来源 fixture

由 [`build_multiformat_fixtures.py`](../build_multiformat_fixtures.py) 程序化生成，逐字节确定性
（同一脚本重跑两次输出完全相同）。脚本只是审查工具，不在 pytest 运行时执行，也不是 parser 运行时
依赖；不依赖 LibreOffice、Word、网络或任何未 pin 的第三方库——EPUB 复用 `../epub_builder.py`，
DOCX/PDF 均为手工构造的最小合法 ZIP/XML 或 PDF 对象流。

重新生成：

```fish
uv run --directory parser python tests/fixtures/build_multiformat_fixtures.py
```

## ready/

五个第一批正式支持格式各一份，均为 3 章、且共同超过正式默认资格门槛（至少 50 段、至少 20,000
正文字符、每章至少 1 段）：

| 文件 | `sourceFormat` | metadata 场景 |
|---|---|---|
| `structured-book.epub` | `epub` | 显式且合法：title/author/language 全部存在 |
| `plain-book.md` | `text` | 全部缺失：title 回退到文档内第一个 H1，author→`Unknown`，language→`und` |
| `structured-book.html` | `html` | 显式但 `lang` 非法（`zzzz-not-a-real-tag`）：language→`und` |
| `structured-book.docx` | `docx` | 显式但缺 author：author→`Unknown` |
| `text-layer-book.pdf` | `pdf_text` | 显式 title，缺 author 与 language：两者均回退 |

`structured-book.epub`、`plain-book.md`、`structured-book.html`、`structured-book.docx` 四个文件
共享**同一份中文正文**（见 `expected-structure.json` 的 `sharedChineseContent`）：书名
「结构感知解析实践」、三章标题、90 个段落、21,560 个正文字符。这让跨格式测试可以断言同一逻辑
内容在四种物理编码下的段落顺序、标题边界与 anchor 消歧行为一致。

其中第二章第 3 段与第 16 段（0-based index 2 与 15）文本逐字符相同，用于验证
`occurrenceIndexAmongSameHash` 消歧；第二章第 10 段之后插入一张 3 列表格；HTML 版本额外把第一章
第 1 段替换成含 `&amp; &mdash; &ldquo; &rdquo; &nbsp;` 等 HTML entity 的段落，并在 `<head>`/`<body>`
中放入 `<style>` `<script>` `<noscript>`，用于验证提取时的过滤与解码；DOCX 版本的书名与章节标题
分别使用 `Heading1`/`Heading2` 样式，正文段落不带样式（默认 `Normal`）。

### PDF 正文为何不复用中文语料

`text-layer-book.pdf` **不**复用上述中文正文，而是使用一份独立但结构对等的英文语料（3 章、每章
20 段、60 段、23,292 字符）。原因：标准 14 内置字体（本夹具使用 `Courier`/`Courier-Bold`，
`WinAnsiEncoding`）只覆盖 Latin-1，要在页面正文中正确显示并可提取中文字形，必须内嵌 CID 字体与
`ToUnicode` CMap；手工构造这一层的正确性成本远超一个 fixture 应该承担的范围。/Info 的 `Title`
仍然是中文（`结构感知解析实践（PDF 版）`，以 UTF-16BE text string 写入），用来单独验证 PDF
**metadata** 层面的 Unicode 处理与**正文字形渲染**是两个独立关注点——前者本夹具已覆盖，后者留给
未来需要内嵌 CJK 字体时的专项 fixture。

PDF 结构要点：

- 9 页，`documentRef` 采用 `page/{n:06d}`（1-based 页号补零到 6 位）；
- 3 个 Outline（书签）条目分别指向每章首页，`chapterFirstPage1Based` 记录在
  `expected-structure.json`；
- 第二章第 12 段与第 2 段（0-based index 1 与 11）文本相同，同样用于验证消歧；
- 存在一个跨页段落（生成时自然产生，不是手工强制拼接）：`expected-structure.json` 的
  `crossPageParagraph` 记录了具体章节/段落 index 与涉及的页码。这里只记录“跨页”这一事实本身，
  不预先断言未来的 PDF adapter 必须把跨页两端的 page-local block 合并成一个逻辑段落——合并与否
  是 Task 6 实现 PDF adapter 时才需要做的产品判断。

## blocked/

`image-only-book.pdf`：5 页，每页内容流只有一个矢量矩形填充（`re f`），没有任何文本展示算子
（`Tj`/`TJ`），可提取文本为空。用于验证 `unsupportedReason=ocr_required` 边界：有页面、有正常
可解析的 PDF 结构，但没有文字层，不能被伪装成已支持扫描版 PDF。

## expected-structure.json

记录每个 fixture 的 `sourceFormat`、标题/作者/语言（含前述 metadata fallback 矩阵）、章节标题
顺序、段落文本顺序、对应物理位置（页码 / DOCX block index / HTML block index / text line range 的
字段名，而非某一次解析的具体运行时坐标值——具体坐标由 Task 4–6 各自的 adapter 实现后在其自身单元
测试中断言）、image-only PDF 的 `ocr_required`、以及 `paragraphCount >= 50` 与
`bodyCharacterCount >= 20_000` 的审计计数。`metadataFallback` 字段单独给出
`metadata-fallback-v1` 规则本身与五个 ready fixture 分别对应的输入/期望输出场景，覆盖显式合法、
全部缺失、显式但非法 language、显式但缺 author 四种组合。

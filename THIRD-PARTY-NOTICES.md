# 第三方声明

## book-to-skill

本项目的 EPUB 格式读取、可选依赖探测与 fallback、文本清理和输入安全检查基础复制并改造自
`book-to-skill`。结构感知章节层、段落锚点、anchor lock 与身份账本由本项目新建，不属于
`book-to-skill` 的原有能力。

```
book-to-skill
Copyright (c) 2025 virgiliojr94
Licensed under the MIT License
```

MIT License 全文见 `licenses/book-to-skill-LICENSE.md`。

复制或改造的文件将在 P0-B 落地时逐个列入下表，并在源文件头部保留简短 attribution。

| 本项目文件 | 来源文件 | 改造说明 |
|---|---|---|
| `parser/books_to_kg/vendor/sanitize.py` | `book_to_skill/sanitize.py` | 仅迁移包路径，无行为改动 |
| `packages/compiler/src/publication/artifact-scan.ts` | `book-to-skill/tools/scan_generated_skill.py` | 从 Python 移植到 TypeScript；保留原始 prompt-injection / 隐藏 Unicode / frontmatter 授权规则与规则 ID 命名，新增按内容用途（executable / quoted / portable-json / local-json）分级的信任层判定，原脚本对整个生成目录只有单一 advisory 严重度 |

### 2026-08-21 多格式来源接入：将改造的范围

以下范围将在多格式来源接入计划（P1-D）落地时逐个补入上表并在源文件头部保留简短 attribution，
不重复创建另一份 license 文件——全部仍受同一份 `licenses/book-to-skill-LICENSE.md` 覆盖：

- **format sniff**：按 magic bytes / 容器结构识别格式，改造自 `book-to-skill` 的格式判定思路；
- **DOCX XML 安全**：DTD/ENTITY 拒绝、压缩比与路径 containment 检查，复用并强化
  `book-to-skill` 现有的 DTD/entity 拒绝逻辑；
- **HTML/text extraction**：HTML 文本提取、清理与标题识别正则，参考 `book-to-skill` 现有实现
  改造；trafilatura 的正文/样板启发式只作为 fixture 参考，不进入本项目固定 stdlib backend；
- **PDF adapter tests**：测试思路参考 `book-to-skill` 对 PDF 文本抽取的测试覆盖面（页序、损坏
  文件、加密内容等），实现改用本项目单独 pin 的 `pypdf`（`pypdf` 本身是独立的 BSD-3-Clause
  依赖，见下方「pypdf」小节，不算作从 `book-to-skill` 复制的代码），不复制其
  `pdftotext -layout` → pypdf → pdfminer.six 的环境驱动 fallback 链。

## pypdf

带文本层 PDF 的逐页文字抽取（`parser/books_to_kg/formats/pdf.py`）使用 `pypdf` 读取
PDF 结构与文本流。第一批唯一 pinned 后端，由 `parser/pyproject.toml` 与
`parser/uv.lock` 锁定版本；生产解析不调用 `pdftotext`、pdfminer 或 Docling 作为静默
fallback。

```
pypdf
Version 5.9.0
Copyright (c) 2006-2008, Mathieu Fenniak
Some contributions copyright (c) 2007, Ashish Kulkarni <kulkarni.ashish@gmail.com>
Some contributions copyright (c) 2014, Steve Witham <switham_github@mac-guyver.com>
Licensed under the BSD-3-Clause License
Source: https://github.com/py-pdf/pypdf
```

BSD-3-Clause License 全文见 `licenses/pypdf-LICENSE.md`。

## elkjs

编译期知识画布布局（`packages/compiler/src/views/layout.ts`）使用 `elkjs` 在 Node.js 中
运行 Eclipse Layout Kernel，为每个 Canvas 预设计算确定性节点坐标。仅是 `packages/compiler`
的编译期依赖，不进入 `packages/web` 浏览器产物（见规格 §6.4）。

```
elkjs
Version 0.12.0
Copyright (c) 2019 TypeFox and others
Licensed under the Eclipse Public License 2.0 (dual-licensed: EPL-2.0 OR GPL-3.0-or-later；本项目选用 EPL-2.0)
```

EPL-2.0 全文见 `licenses/elkjs-LICENSE.md`。

## 书籍来源

本项目是处理用户自行提供的书籍文件的本地工具，不提供、不索引、不推荐任何书籍来源，
也不提供任何规避技术保护措施的能力。原始书籍与完整解析文本保留在本地专属分区
（`data/`、`compiled/`、`local-sources/`），不进入版本控制、不随产物分发。

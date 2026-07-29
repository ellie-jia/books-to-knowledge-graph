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

## 书籍来源

本项目是处理用户自行提供的书籍文件的本地工具，不提供、不索引、不推荐任何书籍来源，
也不提供任何规避技术保护措施的能力。原始书籍与完整解析文本保留在本地专属分区
（`data/`、`compiled/`、`local-sources/`），不进入版本控制、不随产物分发。

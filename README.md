# Books to Knowledge Graph

把 1–N 本支持格式的书籍或文档（EPUB、结构化文本/Markdown/RST/AsciiDoc、HTML、DOCX、带文字层的 PDF）
解析为可追溯的 Book Package，由 Agent 策展为跨书知识网络、可浏览全文来源和 Collection Skill，
并通过可恢复事务发布为本地 Web 应用。

## 快速开始

```fish
npm ci
uv sync --directory parser
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c
npm run serve:published --workspace @bkg/web
```

浏览器打开 `http://127.0.0.1:4173/collections`。

首次构建、增量更新、恢复、测试和常见问题见
[本地启动与测试指南](docs/running-the-app.md)。产品与运行时合同见
[Product Spec](docs/product/product-spec.md)。

# P0-A 工程骨架与数据合同 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立可持续编译的最小工程骨架，把 `docs/product/product-spec.md` 的数据合同固化成可执行的 Schema、确定性工具函数和一条 `fixture → 校验 → 编译 → 三层产物` 的贯通链路。

**Architecture:** 三个运行时各自独立：Python 负责 Parser/CLI（本阶段只建骨架与命令桩），Node.js/TypeScript 负责 Schema 与 Compiler，React 负责 UI 外壳。Schema 作为独立 workspace 包被 Compiler 与 Web 共享，保证「同一份合同、两处消费」。Compiler 本阶段只做机械投影：校验、UID 派生、canonical 序列化、摘录预算截断、三层分区落盘，不做解析、不做锚点迁移、不做 ELK 布局。

**Tech Stack:** Python 3.12 + `uv` + pytest；Node.js 20 + TypeScript + Zod + Vitest + npm
workspaces；React 19 + Vite + React Router + i18next；ESLint（含 `eslint-plugin-i18next`）；
`vitest-axe` + `@testing-library/react`。用户命令以 fish 兼容语法提供，不依赖虚拟环境激活。

---

## 范围边界

**本阶段做：**

- 仓库骨架、`.gitignore`、LICENSE 与 `book-to-skill` attribution
- 全部数据合同的 Zod Schema（Book Package、Book Map、SourceSpan、KnowledgeNode/Edge、Canvas 语义预设、MethodChain、`anchors.lock.json`、`identity.lock.json`、local-sources）
- 确定性工具：canonical JSON、grapheme 计数与摘录截断、UID 派生、`localSourceFingerprint`
- 最小 synthetic fixture（2 节点 / 1 跨书边 / 2 来源）
- 最小 Compiler：fixture → 校验 → `dist/data` + `dist/skills` + `local-sources`
- React 外壳、路由占位、i18n 基础设施、禁硬编码 lint、缺 key 测试、a11y 测试基础
- Python 包骨架与 `analyze/build/update` 命令桩

**本阶段不做（属于后续阶段）：**

| 能力 | 归属 |
|---|---|
| 真实 EPUB 解析、Parser fingerprint、byte-identical 复跑 | P0-B |
| source label resolver、anchor 迁移（`unchanged/moved/changed/ambiguous/missing`） | P0-B |
| 真实 Book Map 与 `connections.yaml` | P0-C |
| identity ledger **实现**（本阶段只定义 Schema） | P0-D1 候选 / P0-D3 提交 |
| ELK 坐标计算、Canvas runtime preset 编译 | P0-D2 |
| Collection Skill 真实生成、安全扫描、原子发布 | P0-D3 |
| 本地 `build-report.json` | P0-D3 |
| 任何真实 UI 页面 | P0-E |

**为什么 `build-report.json` 不在 P0-A：**

1. 它含 `generatedAt`，写进输出根目录会直接破坏本阶段「完整输出树逐字节一致」的验收
   （`snapshotTree()` 递归比较 `outRoot` 全部文件）。为容纳一个当前没有消费者的文件而给
   确定性测试开例外，是把验收变松而不是变强。
2. `publicationFingerprint` 已经落盘在
   `dist/data/collections/<routeKey>/excerpt-registry.json`，不存在「算了却无处保存」的问题。
3. 报告要记录的输入输出 hash、引文预算结果、安全扫描结果和 degraded/发布状态，**只有
   P0-D3 才全部存在**。在 P0-A 或 P0-D1 写出的报告必然是残缺的，D3 还要重写一遍。

约束：`build-report.json` 由 P0-D3 在**发布成功后**写入本地，不进入 `dist/`，不属于确定性
可携带产物，也不参与逐字节一致性比较。

**验收链路：**

```text
fixtures/ui/minimal
→ Zod schema validation
→ minimal Compiler
→ dist/data + dist/skills + local-sources
```

该验收只验证数据合同与编译骨架，**不宣称验证 Parser**。

---

## 文件结构

```text
books-to-knowledge-graph/
├── .gitignore                             ← Task 1，安全网优先
├── LICENSE                                ← Task 1
├── THIRD-PARTY-NOTICES.md                 ← Task 1
├── licenses/book-to-skill-LICENSE.md      ← Task 1
├── package.json                           ← Task 2，npm workspaces 根
├── tsconfig.base.json                     ← Task 2
├── vitest.workspace.ts                    ← Task 23（Task 2 的 vitest.config.ts 在此删除）
├── eslint.config.js                       ← Task 24
├── packages/
│   ├── schema/                            共享数据合同
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts                   统一导出
│   │       ├── primitives.ts              Task 3：key/slug/枚举
│   │       ├── source-display.ts          Task 4：纯渲染类型，隔离对象
│   │       ├── source.ts                  Task 4：SourceLocator / SourceSpan
│   │       ├── knowledge.ts               Task 5：KnowledgeNode / KnowledgeEdge
│   │       ├── book-package.ts            Task 6：manifest/chapters/paragraphs/anchors
│   │       ├── book-map.ts                Task 7：策展 YAML
│   │       ├── locks.ts                   Task 8：anchors.lock / identity.lock
│   │       ├── refs.ts                    Task 9：Collection scoped ref
│   │       ├── presentation.ts            Task 9：Canvas 语义预设 / MethodChain
│   │       ├── runtime.ts                 Task 10：Collection / Book / index
│   │       ├── local-source.ts            Task 10：local-sources 索引与章节分片
│   │       ├── graphemes.ts               Task 12：grapheme 计数与截断
│   │       ├── excerpt-policy.ts          Task 12：可携带摘录预算
│   │       ├── excerpt-registry.ts        Task 12：去重 registry
│   │       └── collection-curation.ts     Task 15：collection.yaml / connections.yaml
│   ├── compiler/                          最小编译器
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── canonical-json.ts          Task 11
│   │       ├── ids.ts                     Task 13
│   │       ├── fingerprint.ts             Task 14
│   │       ├── paths.ts                   Task 17：三层分区常量
│   │       ├── load-fixture.ts            Task 17
│   │       ├── emit-dist-data.ts          Task 18
│   │       ├── emit-local-sources.ts      Task 19
│   │       ├── emit-dist-skills.ts        Task 20
│   │       ├── write-outputs.ts           Task 21：staging + 无陈旧文件整树替换
│   │       └── cli.ts                     Task 21
│   └── web/                               React 外壳
│       ├── package.json                   Task 23
│       ├── tsconfig.json                  Task 23
│       ├── vite.config.ts                 Task 23
│       └── src/
│           ├── main.tsx                   Task 23（Task 24 接入 i18n）
│           ├── routes.tsx                 Task 23
│           ├── data-paths.ts              Task 23
│           ├── pages/                     Task 23：空占位页
│           ├── i18n/                      Task 24
│           └── components/                Task 25：Overlay / KnowledgeNodeCard
├── parser/                                Python
│   ├── pyproject.toml                     Task 22
│   ├── .python-version                    Task 22
│   ├── uv.lock                            Task 22
│   ├── books_to_kg/
│   │   ├── __init__.py
│   │   └── cli.py                         Task 22
│   └── tests/
└── fixtures/
    └── ui/minimal/                        Task 16
```

---

## Task 1：仓库安全网与许可

**Files:**
- Modify: `.gitignore`
- Create: `LICENSE`
- Create: `THIRD-PARTY-NOTICES.md`

这一步排在最前，因为 `data/` 目录里 60MB 受版权保护的 EPUB 目前没有任何忽略规则，一次 `git add .` 就会进入永久历史。

- [ ] **Step 1: 更新 `.gitignore` 的受管理区块**

仓库已经有 `.gitignore`。修改时保留用户维护的其他规则，删除现有的
`.agents/skills/**/references/`，并写入或替换下面的受管理区块；不得用整文件覆盖的方式
丢失 `.claude`、`.cursor` 等已有项目规则。

```gitignore
# BEGIN books-to-knowledge-graph local sources
# 本地专属：含实质原文，不进版本控制。见 copyright-and-source-boundaries.md §7.1
/data/
/.work/
/compiled/
/local-sources/
# END books-to-knowledge-graph local sources

# dist/ 完全可重建；是否入库由项目策略决定，此处默认忽略
dist/

# 依赖与构建缓存
node_modules/
__pycache__/
*.pyc
.pytest_cache/
.venv/
venv/

# 系统文件
.DS_Store
```

上面的依赖、缓存和系统规则只在当前文件尚未包含等价规则时追加；受管理器只拥有
`BEGIN/END` 之间的四条本地来源规则。

> **不要忽略 `.agents/skills/**/references/`。** Skill 是可携带输出，用 `.gitignore` 把
> references 藏起来等于绕过发布扫描，还会让提交后的 Skill 缺少引用索引、与 `dist/skills`
> 浏览副本的 hash 校验失败。正确做法是让 references 本身只含锚点与限长引文
> （Task 20），而不是把它排除在版本控制之外。见
> [`copyright-and-source-boundaries.md` §7.1](../product/copyright-and-source-boundaries.md)。

- [ ] **Step 2: 验证忽略生效**

```fish
git status --short
for path in data .work compiled local-sources
  git check-ignore -q $path; or exit $status
end
git ls-files data .work compiled local-sources
```

Expected：

- `git status` 不再出现 `?? data/`、`.DS_Store` 或其他本地专属目录；
- 每次 `git check-ignore -q` 返回 `0`，表示当前目录已被忽略；返回 `1` 表示当前路径未被
  忽略，大于 `1` 表示命令错误，两者都必须修复。必须逐路径执行，不能用一次多路径调用代替
  “全部被忽略”的断言；
- `git ls-files` 输出为空；`.gitignore` 对已经跟踪的文件无效，这条检查才阻止原书继续留在
  Git 历史中；
- `dist/` 默认忽略只是生成物策略，不把它归类为“含实质原文”的本地专属目录。

- [ ] **Step 3: 创建 `LICENSE`（MIT）**

```text
MIT License

Copyright (c) 2026 Yijing Jia

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 4: 创建 `THIRD-PARTY-NOTICES.md`**

```markdown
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
| _(P0-B 填写)_ | | |

## 书籍来源

本项目是处理用户自行提供的书籍文件的本地工具，不提供、不索引、不推荐任何书籍来源，
也不提供任何规避技术保护措施的能力。原始书籍与完整解析文本保留在本地专属分区
（`data/`、`compiled/`、`local-sources/`），不进入版本控制、不随产物分发。
```

- [ ] **Step 5: 复制 `book-to-skill` 的 MIT License 全文**

`THIRD-PARTY-NOTICES.md` 引用了 `licenses/book-to-skill-LICENSE.md`，必须真的存在——
MIT 要求保留完整许可文本，只写 attribution 段落不够。

```bash
mkdir -p licenses
cp /Users/yijing/projects/OpenSourceProjects/book-to-skill/LICENSE.md \
   licenses/book-to-skill-LICENSE.md
```

Run: `head -3 licenses/book-to-skill-LICENSE.md`
Expected: 输出 MIT License 抬头与 `Copyright (c) 2025 virgiliojr94`。

- [ ] **Step 6: 提交**

```bash
git add .gitignore LICENSE THIRD-PARTY-NOTICES.md licenses/
git commit -m "chore: add gitignore, MIT license and third-party notices"
```

---

## Task 2：Node workspace 与测试基础

**Files:**
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `packages/schema/package.json`
- Create: `packages/schema/tsconfig.json`
- Create: `packages/schema/src/index.ts`
- Test: `packages/schema/src/smoke.test.ts`

- [ ] **Step 1: 创建根 `package.json`**

```json
{
  "name": "books-to-knowledge-graph",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "workspaces": ["packages/*"],
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b packages/schema packages/compiler",
    "lint": "eslint ."
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0",
    "vitest": "^2.1.0"
  },
  "dependencies": {
    "zod": "^3.24.0"
  }
}
```

- [ ] **Step 2: 创建 `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "declaration": true,
    "composite": true,
    "skipLibCheck": true,
    "verbatimModuleSyntax": true
  }
}
```

- [ ] **Step 3: 创建 `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "packages/*/src/**/*.test.tsx"],
    environment: "node",
  },
});
```

- [ ] **Step 4: 创建 schema 包**

`packages/schema/package.json`:

```json
{
  "name": "@bkg/schema",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts"
}
```

`packages/schema/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist" },
  "include": ["src"]
}
```

`packages/schema/src/index.ts`:

```ts
export const SCHEMA_VERSION = 1;
```

- [ ] **Step 5: 写冒烟测试**

`packages/schema/src/smoke.test.ts`:

```ts
import { countGraphemes } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./index.js";

describe("schema package", () => {
  it("exposes a schema version", () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});
```

- [ ] **Step 6: 安装并运行**

```bash
npm install
npm test
```

Expected: 1 passed。

- [ ] **Step 7: 提交**

```bash
git add package.json package-lock.json tsconfig.base.json vitest.config.ts packages/
git commit -m "chore: set up node workspace with typescript and vitest"
```

---

## Task 3：Schema — 基础类型与语义 key 规则

对应规格 [§7.2](../product/product-spec.md#72-agent-不直接维护-uid)：拒绝纯序号 key、要求 kebab-case 语义 slug。

**Files:**
- Create: `packages/schema/src/primitives.ts`
- Test: `packages/schema/src/primitives.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  semanticKeySchema,
  provenanceNodeSchema,
  provenanceEdgeSchema,
  titleSourceSchema,
  semanticRelationTypeSchema,
  structuralRelationTypeSchema,
  knowledgeEdgeTypeSchema,
  collectionConnectionStateSchema,
  nodeTypeSchema,
} from "./primitives.js";

describe("semanticKeySchema", () => {
  it("accepts kebab-case semantic slugs", () => {
    expect(semanticKeySchema.parse("suspend-core-dispute")).toBe("suspend-core-dispute");
    expect(semanticKeySchema.parse("deadlock")).toBe("deadlock");
    expect(semanticKeySchema.parse("ch07-note2")).toBe("ch07-note2");
  });

  it("rejects ordinal keys with a specific message", () => {
    const result = semanticKeySchema.safeParse("A1");
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("纯序号");
    }
  });

  it("rejects other ordinal shapes", () => {
    for (const key of ["H1", "1", "A12"]) {
      expect(semanticKeySchema.safeParse(key).success).toBe(false);
    }
  });

  it("rejects non-kebab-case keys", () => {
    for (const key of ["SuspendCore", "suspend_core", "-leading", "trailing-", "a--b"]) {
      expect(semanticKeySchema.safeParse(key).success).toBe(false);
    }
  });
});

describe("enums", () => {
  it("restricts node provenance to three values", () => {
    expect(provenanceNodeSchema.options).toEqual([
      "author_explicit",
      "author_implied",
      "ai_synthesis",
    ]);
    expect(provenanceNodeSchema.safeParse("agent_curated").success).toBe(false);
    expect(provenanceNodeSchema.safeParse("ai_summary").success).toBe(false);
  });

  it("restricts edge provenance to two values", () => {
    expect(provenanceEdgeSchema.options).toEqual(["author_explicit", "agent_curated"]);
  });

  it("restricts title source to two values", () => {
    expect(titleSourceSchema.options).toEqual(["author_term", "curated_label"]);
  });

  it("keeps SemanticRelationType at fourteen values", () => {
    expect(semanticRelationTypeSchema.options).toHaveLength(14);
    expect(semanticRelationTypeSchema.safeParse("complementary_combination").success).toBe(true);
  });

  it("keeps structural relations out of the semantic enum", () => {
    expect(semanticRelationTypeSchema.safeParse("followed_by").success).toBe(false);
    expect(structuralRelationTypeSchema.options).toEqual(["followed_by", "branches_to"]);
  });

  it("unions both into the knowledge edge type domain", () => {
    expect(knowledgeEdgeTypeSchema.safeParse("followed_by").success).toBe(true);
    expect(knowledgeEdgeTypeSchema.safeParse("supports").success).toBe(true);
  });

  it("never lets the collection state into an edge type", () => {
    expect(knowledgeEdgeTypeSchema.safeParse("no_reliable_connection").success).toBe(false);
    expect(collectionConnectionStateSchema.safeParse("no_reliable_connection").success).toBe(true);
  });

  it("covers the curated node types", () => {
    expect(nodeTypeSchema.safeParse("method").success).toBe(true);
    expect(nodeTypeSchema.safeParse("principle").success).toBe(true);
    expect(nodeTypeSchema.safeParse("nonsense").success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/primitives.test.ts`
Expected: FAIL，`Failed to resolve import "./primitives.js"`。

- [ ] **Step 3: 实现 `primitives.ts`**

```ts
import { z } from "zod";

const ORDINAL_KEY = /^[A-Z]?\d+$/;
const KEBAB_SEMANTIC_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 语义 key：拒绝纯序号，要求 kebab-case。见规格 §7.2。 */
export const semanticKeySchema = z
  .string()
  .min(1)
  .refine((value) => !ORDINAL_KEY.test(value), {
    message: "key 不能是纯序号形态（如 A1、H1、1），必须使用语义 slug",
  })
  .refine((value) => KEBAB_SEMANTIC_KEY.test(value), {
    message: "key 必须匹配 ^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
  });

/** 语义关系（14 个）。`no_reliable_connection` 是 Collection 状态，不入此枚举。见 §2.3.1。 */
export const semanticRelationTypeSchema = z.enum([
  "common_question",
  "shared_domain",
  "convergent_conclusion",
  "complementary_combination",
  "knowledge_to_action",
  "different_methods_same_goal",
  "different_levels",
  "multiple_perspectives",
  "different_contexts",
  "condition_limits",
  "supports",
  "diverges",
  "contradicts",
  "partial_overlap",
]);

/** 书内结构关系（§2.3.2）。只允许连接同一本非空 bookKey 的两个节点。 */
export const structuralRelationTypeSchema = z.enum(["followed_by", "branches_to"]);

/** KnowledgeEdge 的完整类型域。 */
export const knowledgeEdgeTypeSchema = z.union([
  semanticRelationTypeSchema,
  structuralRelationTypeSchema,
]);

/** Collection 分析状态，刻意不混入任何 KnowledgeEdge Schema。 */
export const collectionConnectionStateSchema = z.enum(["no_reliable_connection"]);

export const nodeTypeSchema = z.enum([
  "question",
  "claim",
  "principle",
  "method",
  "step",
  "condition",
  "case",
  "limitation",
  "objection",
  "open_question",
]);

export const provenanceNodeSchema = z.enum([
  "author_explicit",
  "author_implied",
  "ai_synthesis",
]);

export const provenanceEdgeSchema = z.enum(["author_explicit", "agent_curated"]);

export const titleSourceSchema = z.enum(["author_term", "curated_label"]);

export const sourceGranularitySchema = z.enum(["paragraph", "chapter", "document"]);

export const traceabilityStatusSchema = z.enum(["ready", "degraded", "unsupported"]);

export const anchorMigrationStatusSchema = z.enum([
  "unchanged",
  "moved",
  "changed",
  "ambiguous",
  "missing",
]);

export type SemanticKey = z.infer<typeof semanticKeySchema>;
export type SemanticRelationType = z.infer<typeof semanticRelationTypeSchema>;
export type StructuralRelationType = z.infer<typeof structuralRelationTypeSchema>;
export type KnowledgeEdgeType = z.infer<typeof knowledgeEdgeTypeSchema>;
export type CollectionConnectionState = z.infer<typeof collectionConnectionStateSchema>;
export type NodeType = z.infer<typeof nodeTypeSchema>;
export type ProvenanceNode = z.infer<typeof provenanceNodeSchema>;
export type ProvenanceEdge = z.infer<typeof provenanceEdgeSchema>;
export type TitleSource = z.infer<typeof titleSourceSchema>;
```

> 三个枚举严格对应规格 §2.3.1 与 §2.3.2 的类型合同：`SemanticRelationType`（14 个）、
> `StructuralRelationType`（2 个）、`KnowledgeEdgeType`（二者 union）。
> `CollectionConnectionState` 单列，永不混入 KnowledgeEdge Schema。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/primitives.test.ts`
Expected: PASS，10 tests。

- [ ] **Step 5: 从 index 导出**

`packages/schema/src/index.ts` 追加：

```ts
export * from "./primitives.js";
```

- [ ] **Step 6: 提交**

```bash
git add packages/schema/src/primitives.ts packages/schema/src/primitives.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add semantic key rules and core enums"
```

---

## Task 4：Schema — 来源合同与 display 类型隔离

对应规格 [§7.3 SourceSpan](../product/product-spec.md#73-ui-运行时核心对象)：`display` 只用于渲染，不参与身份、迁移、UID 或兜底定位。

**Files:**
- Create: `packages/schema/src/source-display.ts`
- Create: `packages/schema/src/source.ts`
- Test: `packages/schema/src/source.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { sourceSpanSchema, sourceLocatorSchema } from "./source.js";

const validSpan = {
  key: "fixture-alpha/deadlock-peripheral-issues",
  bookKey: "fixture-alpha",
  chapterKey: "ch01",
  anchorIds: ["pa_alpha01", "pa_alpha02"],
  quote: "一段限长原文摘录。",
  display: {
    chapterLabel: "Fixture Alpha 第一章",
    paragraphStart: 1,
    paragraphEnd: 2,
  },
};

describe("sourceSpanSchema", () => {
  it("accepts a well-formed span", () => {
    expect(sourceSpanSchema.parse(validSpan)).toEqual(validSpan);
  });

  it("rejects a span with no anchorIds", () => {
    expect(sourceSpanSchema.safeParse({ ...validSpan, anchorIds: [] }).success).toBe(false);
  });

  it("rejects a legacy context field", () => {
    const withContext = { ...validSpan, context: "不应存在的前后文" };
    const result = sourceSpanSchema.safeParse(withContext);
    expect(result.success).toBe(false);
  });

  it("rejects legacy bare paragraph ordinals at the top level", () => {
    const withOrdinals = { ...validSpan, startParagraph: 1, endParagraph: 2 };
    expect(sourceSpanSchema.safeParse(withOrdinals).success).toBe(false);
  });
});

describe("sourceLocatorSchema", () => {
  it("carries only identity fields", () => {
    const locator = sourceLocatorSchema.parse(validSpan);
    expect(Object.keys(locator).sort()).toEqual(["anchorIds", "bookKey", "chapterKey"]);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/source.test.ts`
Expected: FAIL，无法解析 `./source.js`。

- [ ] **Step 3: 实现 `source-display.ts`**

```ts
import { z } from "zod";

/**
 * 纯渲染字段。禁止在 resolver、anchor 迁移、UID 生成或任何定位路径中导入本模块。
 * 由 ESLint no-restricted-imports 规则强制（见根 eslint.config.js）。
 */
export const sourceDisplaySchema = z
  .object({
    chapterLabel: z.string().min(1),
    paragraphStart: z.number().int().nonnegative(),
    paragraphEnd: z.number().int().nonnegative(),
  })
  .strict()
  .refine((value) => value.paragraphEnd >= value.paragraphStart, {
    message: "paragraphEnd 不得小于 paragraphStart",
  });

export type SourceDisplay = z.infer<typeof sourceDisplaySchema>;
```

- [ ] **Step 4: 实现 `source.ts`**

```ts
import { z } from "zod";
import { sourceDisplaySchema } from "./source-display.js";

export const anchorIdSchema = z.string().regex(/^pa_[a-z0-9]+$/);

/** 运行时来源身份。Resolver 只接受这个形状。 */
export const sourceLocatorSchema = z
  .object({
    bookKey: z.string().min(1),
    chapterKey: z.string().min(1),
    anchorIds: z.array(anchorIdSchema).min(1),
  })
  .strict();

export const sourceSpanSchema = z
  .object({
    key: z.string().min(1),
    bookKey: z.string().min(1),
    chapterKey: z.string().min(1),
    anchorIds: z.array(anchorIdSchema).min(1),
    quote: z.string().min(1),
    display: sourceDisplaySchema,
  })
  .strict();

export type SourceLocator = z.infer<typeof sourceLocatorSchema>;
export type SourceSpan = z.infer<typeof sourceSpanSchema>;

/** 从完整 span 取出身份部分，丢弃 display。 */
export function toLocator(span: SourceSpan): SourceLocator {
  return {
    bookKey: span.bookKey,
    chapterKey: span.chapterKey,
    anchorIds: span.anchorIds,
  };
}
```

> `.strict()` 是关键：它让「遗留 `context` 字段」和「裸段落序号」这两个测试通过，也就是把规格里的禁令变成机器可执行的约束。

- [ ] **Step 5: 修正 locator 测试的解析路径**

`sourceLocatorSchema.parse(validSpan)` 在 `.strict()` 下会因多余字段失败。把测试改为使用 `toLocator`：

```ts
import { sourceSpanSchema, toLocator } from "./source.js";

describe("toLocator", () => {
  it("carries only identity fields", () => {
    const locator = toLocator(sourceSpanSchema.parse(validSpan));
    expect(Object.keys(locator).sort()).toEqual(["anchorIds", "bookKey", "chapterKey"]);
  });
});
```

删除原 `sourceLocatorSchema` 的 describe 块，改用上面这段。

- [ ] **Step 6: 运行确认通过**

Run: `npx vitest run packages/schema/src/source.test.ts`
Expected: PASS，5 tests。

- [ ] **Step 7: 导出并提交**

`packages/schema/src/index.ts` 追加：

```ts
export * from "./source-display.js";
export * from "./source.js";
```

```bash
git add packages/schema/src/source-display.ts packages/schema/src/source.ts packages/schema/src/source.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add source contracts with display isolation"
```

---

## Task 5：Schema — KnowledgeNode 与 KnowledgeEdge

对应规格 [§7.3](../product/product-spec.md#73-ui-运行时核心对象) 与 [§7.4](../product/product-spec.md#74-provenance)：`ai_synthesis` 的 `bookKey` 必须为空；跨书 `explanation` 1–3 句且 ≤500 graphemes。

**Files:**
- Create: `packages/schema/src/knowledge.ts`
- Test: `packages/schema/src/knowledge.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { knowledgeNodeSchema, knowledgeEdgeSchema } from "./knowledge.js";

const bookNode = {
  id: "n_f3a821",
  type: "method",
  title: "暂时搁置核心争议",
  summary: "核心问题无法推进时，暂时处理较容易达成一致的外围问题。",
  bookKey: "fixture-alpha",
  sourceKeys: ["fixture-alpha/deadlock-peripheral-issues"],
  provenance: "author_explicit",
  titleSource: "curated_label",
};

const synthesisNode = {
  id: "n_syn_210a",
  type: "claim",
  title: "组合解决路径",
  summary: "先恢复推进，再重构争议问题。",
  bookKey: null,
  sourceKeys: [],
  provenance: "ai_synthesis",
  titleSource: "curated_label",
  supportedBy: ["n_f3a821", "n_8ac109"],
};

describe("knowledgeNodeSchema", () => {
  it("accepts a book node", () => {
    expect(knowledgeNodeSchema.parse(bookNode)).toBeTruthy();
  });

  it("accepts an ai_synthesis node with null bookKey and two supports", () => {
    expect(knowledgeNodeSchema.parse(synthesisNode)).toBeTruthy();
  });

  it("rejects ai_synthesis with a bookKey", () => {
    const bad = { ...synthesisNode, bookKey: "fixture-alpha" };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects ai_synthesis supported by fewer than two nodes", () => {
    const bad = { ...synthesisNode, supportedBy: ["n_f3a821"] };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a book node with null bookKey", () => {
    const bad = { ...bookNode, bookKey: null };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects summary longer than 280 characters", () => {
    const bad = { ...bookNode, summary: "长".repeat(281) };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects agent_curated node provenance", () => {
    const bad = { ...bookNode, provenance: "agent_curated" };
    expect(knowledgeNodeSchema.safeParse(bad).success).toBe(false);
  });
});

const crossBookEdge = {
  id: "e_14bc02",
  from: "n_f3a821",
  to: "n_8ac109",
  type: "complementary_combination",
  explanation:
    "前者通过调整节奏让谈判恢复推进，后者提供推进后重新定义争议的方法；组合使用可以避免恢复谈判后再次回到原有僵局。",
  evidenceSourceKeys: [
    "fixture-alpha/deadlock-peripheral-issues",
    "fixture-beta/reframe-position-as-interest",
  ],
  provenance: "agent_curated",
  crossBook: true,
};

describe("knowledgeEdgeSchema", () => {
  it("accepts a cross-book edge", () => {
    expect(knowledgeEdgeSchema.parse(crossBookEdge)).toBeTruthy();
  });

  it("rejects a cross-book edge with author_explicit provenance", () => {
    const bad = { ...crossBookEdge, provenance: "author_explicit" };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cross-book edge with fewer than two evidence sources", () => {
    const bad = { ...crossBookEdge, evidenceSourceKeys: ["fixture-alpha/x"] };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cross-book explanation longer than 500 graphemes", () => {
    const bad = { ...crossBookEdge, explanation: "字".repeat(501) };
    expect(knowledgeEdgeSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts an intra-book structural edge with author_explicit", () => {
    const intra = {
      id: "e_9a01bc",
      from: "n_f3a821",
      to: "n_24f810",
      type: "followed_by",
      explanation: "先搁置核心争议，再从外围问题恢复推进。",
      evidenceSourceKeys: ["fixture-alpha/deadlock-peripheral-issues"],
      provenance: "author_explicit",
      crossBook: false,
    };
    expect(knowledgeEdgeSchema.parse(intra)).toBeTruthy();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/knowledge.test.ts`
Expected: FAIL，无法解析 `./knowledge.js`。

- [ ] **Step 3: 实现 `knowledge.ts`**

```ts
import { z } from "zod";
import {
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  provenanceEdgeSchema,
  provenanceNodeSchema,
  structuralRelationTypeSchema,
  titleSourceSchema,
} from "./primitives.js";

const CROSS_BOOK_EXPLANATION_MAX = 500;

export const knowledgeNodeSchema = z
  .object({
    id: z.string().regex(/^n_[a-z0-9_]+$/),
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: z.string().min(1).max(280),
    bookKey: z.string().min(1).nullable(),
    sourceKeys: z.array(z.string().min(1)),
    provenance: provenanceNodeSchema,
    titleSource: titleSourceSchema,
    supportedBy: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .superRefine((node, ctx) => {
    if (node.provenance === "ai_synthesis") {
      if (node.bookKey !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ai_synthesis 节点的 bookKey 必须为 null",
          path: ["bookKey"],
        });
      }
      if (!node.supportedBy || node.supportedBy.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ai_synthesis 节点必须由至少两个书内知识节点支持",
          path: ["supportedBy"],
        });
      }
      return;
    }
    if (node.bookKey === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "非 ai_synthesis 节点必须归属一本书",
        path: ["bookKey"],
      });
    }
    if (node.sourceKeys.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "书内节点必须至少引用一个来源",
        path: ["sourceKeys"],
      });
    }
  });

export const knowledgeEdgeSchema = z
  .object({
    id: z.string().regex(/^e_[a-z0-9_]+$/),
    from: z.string().min(1),
    to: z.string().min(1),
    type: knowledgeEdgeTypeSchema,
    explanation: z.string().min(1),
    evidenceSourceKeys: z.array(z.string().min(1)).min(1),
    provenance: provenanceEdgeSchema,
    crossBook: z.boolean(),
  })
  .strict()
  .superRefine((edge, ctx) => {
    // §2.3.2：结构关系只允许连接同一本非空 bookKey 的两个节点。
    const isStructural = structuralRelationTypeSchema.safeParse(edge.type).success;
    if (isStructural && edge.crossBook) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "结构关系（followed_by / branches_to）不得跨书",
        path: ["type"],
      });
    }
    if (!edge.crossBook) return;
    if (edge.provenance !== "agent_curated") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "跨书边的 provenance 必须是 agent_curated",
        path: ["provenance"],
      });
    }
    if (edge.evidenceSourceKeys.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "跨书边必须引用两端来源",
        path: ["evidenceSourceKeys"],
      });
    }
    if ([...edge.explanation].length > CROSS_BOOK_EXPLANATION_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 不超过 ${CROSS_BOOK_EXPLANATION_MAX} 个字符`,
        path: ["explanation"],
      });
    }
  });

export type KnowledgeNode = z.infer<typeof knowledgeNodeSchema>;
export type KnowledgeEdge = z.infer<typeof knowledgeEdgeSchema>;
```

> `[...str].length` 按 code point 计数，对 CJK 与本 fixture 足够。精确的 grapheme 计数在 Task 12 统一实现，Task 12 完成后回来把这里换成 `countGraphemes`。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/knowledge.test.ts`
Expected: PASS，12 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./knowledge.js";`

```bash
git add packages/schema/src/knowledge.ts packages/schema/src/knowledge.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add knowledge node and edge contracts"
```

---

## Task 6：Schema — Book Package

对应规格 [§8.2](../product/product-spec.md#82-阶段一确定性解析)：`manifest.json`、`chapters.json`、`paragraphs.jsonl`、`anchors.json`。

**Files:**
- Create: `packages/schema/src/book-package.ts`
- Test: `packages/schema/src/book-package.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  bookManifestSchema,
  chaptersFileSchema,
  paragraphRecordSchema,
  anchorsFileSchema,
} from "./book-package.js";

const manifest = {
  bookKey: "fixture-alpha",
  title: "Fixture Alpha",
  author: "Fixture Author A",
  language: "zh-CN",
  sourceFile: "fixtures/ui/minimal/books/fixture-alpha.txt",
  sourceSha256: "sha256:aaaabbbbcccc",
  parserFingerprint: "parser_fixture0",
  bookPackageSchemaVersion: 1,
  sourceGranularity: "paragraph",
  traceabilityStatus: "ready",
  contentType: "text",
};

describe("bookManifestSchema", () => {
  it("accepts a ready paragraph-level manifest", () => {
    expect(bookManifestSchema.parse(manifest)).toBeTruthy();
  });

  it("rejects an unknown granularity", () => {
    expect(
      bookManifestSchema.safeParse({ ...manifest, sourceGranularity: "sentence" }).success,
    ).toBe(false);
  });

  it("keeps degraded and unsupported representable", () => {
    expect(
      bookManifestSchema.safeParse({ ...manifest, traceabilityStatus: "unsupported" }).success,
    ).toBe(true);
  });
});

describe("chaptersFileSchema", () => {
  it("accepts chapters with ordered anchor lists", () => {
    const chapters = {
      bookKey: "fixture-alpha",
      chapters: [
        {
          chapterKey: "ch01",
          title: "Fixture Alpha 第一章",
          order: 1,
          anchorIds: ["pa_alpha01", "pa_alpha02"],
        },
      ],
    };
    expect(chaptersFileSchema.parse(chapters)).toBeTruthy();
  });

  it("rejects a chapter with no paragraphs", () => {
    const bad = {
      bookKey: "fixture-alpha",
      chapters: [{ chapterKey: "ch01", title: "空章", order: 1, anchorIds: [] }],
    };
    expect(chaptersFileSchema.safeParse(bad).success).toBe(false);
  });
});

describe("paragraphRecordSchema", () => {
  it("accepts a paragraph record", () => {
    expect(
      paragraphRecordSchema.parse({
        anchorId: "pa_alpha01",
        chapterKey: "ch01",
        order: 1,
        text: "第一段正文。",
      }),
    ).toBeTruthy();
  });
});

describe("anchorsFileSchema", () => {
  it("accepts anchors with context hashes and null boundaries", () => {
    const anchors = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: "sha256:1111",
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: "sha256:2222",
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    };
    expect(anchorsFileSchema.parse(anchors)).toBeTruthy();
  });

  it("rejects duplicate anchorIds", () => {
    const dup = {
      bookKey: "fixture-alpha",
      anchors: [
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: "sha256:1111",
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
        {
          anchorId: "pa_alpha01",
          spineHref: "fixture/ch01.xhtml",
          fragment: null,
          textHash: "sha256:3333",
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 2,
        },
      ],
    };
    expect(anchorsFileSchema.safeParse(dup).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/book-package.test.ts`
Expected: FAIL，无法解析 `./book-package.js`。

- [ ] **Step 3: 实现 `book-package.ts`**

```ts
import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { anchorIdSchema } from "./source.js";
import { sourceGranularitySchema, traceabilityStatusSchema } from "./primitives.js";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]+$/);

export const bookManifestSchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    sourceFile: z.string().min(1),
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    bookPackageSchemaVersion: z.number().int().positive(),
    sourceGranularity: sourceGranularitySchema,
    traceabilityStatus: traceabilityStatusSchema,
    contentType: z.enum(["text", "technical"]),
  })
  .strict();

export const chapterSchema = z
  .object({
    chapterKey: z.string().min(1),
    title: z.string().min(1),
    order: z.number().int().positive(),
    anchorIds: z.array(anchorIdSchema).min(1, "每个规范化章节至少包含 1 个段落"),
  })
  .strict();

export const chaptersFileSchema = z
  .object({
    bookKey: z.string().min(1),
    chapters: z.array(chapterSchema).min(1),
  })
  .strict();

export const paragraphRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    chapterKey: z.string().min(1),
    order: z.number().int().positive(),
    text: z.string().min(1),
  })
  .strict();

export const anchorRecordSchema = z
  .object({
    anchorId: anchorIdSchema,
    spineHref: z.string().min(1),
    fragment: z.string().min(1).nullable(),
    textHash: sha256Schema,
    occurrenceIndexAmongSameHash: z.number().int().nonnegative(),
    previousHash: sha256Schema.nullable(),
    nextHash: sha256Schema.nullable(),
    chapterKey: z.string().min(1),
    paragraphOrder: z.number().int().positive(),
  })
  .strict();

export const anchorsFileSchema = z
  .object({
    bookKey: z.string().min(1),
    anchors: z.array(anchorRecordSchema).min(1),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const anchor of file.anchors) {
      if (seen.has(anchor.anchorId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `anchorId 碰撞：${anchor.anchorId}`,
          path: ["anchors"],
        });
      }
      seen.add(anchor.anchorId);
    }
  });

export type BookManifest = z.infer<typeof bookManifestSchema>;
export type ChaptersFile = z.infer<typeof chaptersFileSchema>;
export type ParagraphRecord = z.infer<typeof paragraphRecordSchema>;
export type AnchorsFile = z.infer<typeof anchorsFileSchema>;
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/book-package.test.ts`
Expected: PASS，7 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./book-package.js";`

```bash
git add packages/schema/src/book-package.ts packages/schema/src/book-package.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add book package contracts"
```

---

## Task 7：Schema — Book Map 策展 YAML

对应规格 [§7.2](../product/product-spec.md) 与 [§8.3](../product/product-spec.md)：Agent 单向写入，含 `sources` / `themes` / `items` / `relations` / `retiredKeys`。

**Files:**
- Create: `packages/schema/src/book-map.ts`
- Test: `packages/schema/src/book-map.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { bookMapSchema } from "./book-map.js";

const bookMap = {
  book: "fixture-alpha",
  focus_summary: "示例书 A 的关注点。",
  sources: {
    "deadlock-peripheral-issues": {
      chapterHint: "Fixture Alpha 第一章",
      rangeHint: "p001-p002",
      quoteHint: "外围问题先行推进。",
    },
  },
  themes: [{ key: "deadlock", title: "僵局处理", sourceRefs: ["deadlock-peripheral-issues"] }],
  items: [
    {
      key: "suspend-core-dispute",
      type: "method",
      title: "暂时搁置核心争议",
      summary: "核心问题无法推进时，先处理外围问题。",
      sourceRefs: ["deadlock-peripheral-issues"],
      provenance: "author_explicit",
      titleSource: "curated_label",
    },
  ],
  relations: [],
  retiredKeys: { items: [], relations: [], sources: [] },
};

describe("bookMapSchema", () => {
  it("accepts a minimal book map", () => {
    expect(bookMapSchema.parse(bookMap)).toBeTruthy();
  });

  it("rejects an item referencing an undeclared source label", () => {
    const bad = {
      ...bookMap,
      items: [{ ...bookMap.items[0]!, sourceRefs: ["not-declared"] }],
    };
    const result = bookMapSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("未声明的 source label");
    }
  });

  it("rejects a relation whose endpoint is not an item key", () => {
    const bad = {
      ...bookMap,
      relations: [
        {
          key: "suspend-before-peripheral",
          from: "suspend-core-dispute",
          to: "missing-item",
          type: "followed_by",
          explanation: "先搁置，再推进。",
          provenance: "agent_curated",
        },
      ],
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a quoteHint longer than 100 graphemes", () => {
    const bad = {
      ...bookMap,
      sources: {
        "deadlock-peripheral-issues": {
          ...bookMap.sources["deadlock-peripheral-issues"]!,
          quoteHint: "字".repeat(101),
        },
      },
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate item keys", () => {
    const bad = { ...bookMap, items: [bookMap.items[0]!, bookMap.items[0]!] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects ordinal item keys", () => {
    const bad = { ...bookMap, items: [{ ...bookMap.items[0]!, key: "A1" }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an item key that also appears in retiredKeys", () => {
    const bad = {
      ...bookMap,
      retiredKeys: { items: ["suspend-core-dispute"], relations: [], sources: [] },
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/book-map.test.ts`
Expected: FAIL，无法解析 `./book-map.js`。

- [ ] **Step 3: 实现 `book-map.ts`**

```ts
import { z } from "zod";
import {
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  provenanceEdgeSchema,
  provenanceNodeSchema,
  semanticKeySchema,
  titleSourceSchema,
} from "./primitives.js";

/** quoteHint 只用于迁移交叉校验，不是原文存档。见版权边界。 */
const QUOTE_HINT_MAX = 100;

export const sourceDeclarationSchema = z
  .object({
    chapterHint: z.string().min(1),
    rangeHint: z.string().min(1),
    quoteHint: z.string().min(1),
  })
  .strict()
  .refine((value) => [...value.quoteHint].length <= QUOTE_HINT_MAX, {
    message: `quoteHint 不超过 ${QUOTE_HINT_MAX} 个字符`,
    path: ["quoteHint"],
  });

export const bookMapItemSchema = z
  .object({
    key: semanticKeySchema,
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: z.string().min(1).max(280),
    sourceRefs: z.array(semanticKeySchema).min(1),
    provenance: provenanceNodeSchema,
    titleSource: titleSourceSchema,
    details: z.string().optional(),
    steps: z.array(z.string()).optional(),
    when_to_use: z.string().optional(),
    limitations: z.string().optional(),
  })
  .strict();

export const bookMapRelationSchema = z
  .object({
    key: semanticKeySchema,
    from: semanticKeySchema,
    to: semanticKeySchema,
    type: knowledgeEdgeTypeSchema,
    explanation: z.string().min(1),
    provenance: provenanceEdgeSchema,
  })
  .strict();

export const bookMapThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    sourceRefs: z.array(semanticKeySchema).min(1),
  })
  .strict();

export const bookMapSchema = z
  .object({
    book: z.string().min(1),
    focus_summary: z.string().min(1),
    sources: z.record(semanticKeySchema, sourceDeclarationSchema),
    themes: z.array(bookMapThemeSchema).default([]),
    items: z.array(bookMapItemSchema).min(1),
    relations: z.array(bookMapRelationSchema).default([]),
    retiredKeys: z
      .object({
        items: z.array(semanticKeySchema).default([]),
        relations: z.array(semanticKeySchema).default([]),
        sources: z.array(semanticKeySchema).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((map, ctx) => {
    const sourceLabels = new Set(Object.keys(map.sources));
    const itemKeys = new Set<string>();
    const relationKeys = new Set<string>();

    const requireUnique = (key: string, seen: Set<string>, label: string, path: string) => {
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} key 重复：${key}`,
          path: [path],
        });
      }
      seen.add(key);
    };

    const requireSourceRefs = (refs: readonly string[], path: string) => {
      for (const ref of refs) {
        if (!sourceLabels.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `引用了未声明的 source label：${ref}`,
            path: [path],
          });
        }
      }
    };

    for (const theme of map.themes) requireSourceRefs(theme.sourceRefs, "themes");
    for (const item of map.items) {
      requireUnique(item.key, itemKeys, "item", "items");
      requireSourceRefs(item.sourceRefs, "items");
    }
    for (const relation of map.relations) {
      requireUnique(relation.key, relationKeys, "relation", "relations");
      for (const endpoint of [relation.from, relation.to]) {
        if (!itemKeys.has(endpoint)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `关系端点不是本书的 item key：${endpoint}`,
            path: ["relations"],
          });
        }
      }
    }

    const conflicts: Array<[readonly string[], Set<string>, string]> = [
      [map.retiredKeys.items, itemKeys, "items"],
      [map.retiredKeys.relations, relationKeys, "relations"],
      [map.retiredKeys.sources, sourceLabels, "sources"],
    ];
    for (const [retired, active, path] of conflicts) {
      for (const key of retired) {
        if (active.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `key 同时出现在活跃列表与 retiredKeys：${key}`,
            path: ["retiredKeys", path],
          });
        }
      }
    }
  });

export type BookMap = z.infer<typeof bookMapSchema>;
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/book-map.test.ts`
Expected: PASS，7 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./book-map.js";`

```bash
git add packages/schema/src/book-map.ts packages/schema/src/book-map.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add book map curation contract"
```

---

## Task 8：Schema — anchors.lock 与 identity.lock

对应规格 [§8.2 Source label 与 anchor lock](../product/product-spec.md) 与 [§7.2](../product/product-spec.md)。本任务只定义 Schema，账本**实现**属于 P0-D。

**Files:**
- Create: `packages/schema/src/locks.ts`
- Test: `packages/schema/src/locks.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { anchorsLockSchema, identityLockSchema } from "./locks.js";

const anchorsLock = {
  "deadlock-peripheral-issues": {
    resolvedAnchorIds: ["pa_alpha01", "pa_alpha02"],
    resolvedDisplayRange: "fixture-alpha/ch01/p001-p002",
    status: "unchanged",
    sourceSha256: "sha256:aaaa",
    parserFingerprint: "parser_fixture0",
    anchorResolverFingerprint: "resolver_fixture0",
  },
};

describe("anchorsLockSchema", () => {
  it("accepts a resolved lock entry", () => {
    expect(anchorsLockSchema.parse(anchorsLock)).toBeTruthy();
  });

  it("accepts every migration status", () => {
    for (const status of ["unchanged", "moved", "changed", "ambiguous", "missing"]) {
      const entry = { ...anchorsLock["deadlock-peripheral-issues"]!, status };
      expect(anchorsLockSchema.safeParse({ x: entry }).success).toBe(true);
    }
  });

  it("rejects an unknown status", () => {
    const bad = { x: { ...anchorsLock["deadlock-peripheral-issues"]!, status: "ok" } };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an isolated status that still claims resolved anchors", () => {
    const bad = {
      x: {
        ...anchorsLock["deadlock-peripheral-issues"]!,
        status: "missing",
        resolvedAnchorIds: ["pa_alpha01"],
      },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a timestamp field that would create noisy diffs", () => {
    const bad = {
      x: { ...anchorsLock["deadlock-peripheral-issues"]!, resolvedAt: "2026-07-28T00:00:00Z" },
    };
    expect(anchorsLockSchema.safeParse(bad).success).toBe(false);
  });
});

describe("identityLockSchema", () => {
  it("accepts a published key ledger", () => {
    const ledger = {
      schemaVersion: 1,
      publishedKeys: {
        items: {
          "suspend-core-dispute": {
            status: "active",
            firstPublishedManifestHash: "sha256:bbbb",
          },
        },
        relations: {},
        sources: {},
        presentations: {},
      },
    };
    expect(identityLockSchema.parse(ledger)).toBeTruthy();
  });

  it("rejects an unknown key status", () => {
    const bad = {
      schemaVersion: 1,
      publishedKeys: {
        items: { x: { status: "deleted", firstPublishedManifestHash: "sha256:bbbb" } },
        relations: {},
        sources: {},
        presentations: {},
      },
    };
    expect(identityLockSchema.safeParse(bad).success).toBe(false);
  });

  it("requires all four key scopes", () => {
    const bad = { schemaVersion: 1, publishedKeys: { items: {}, relations: {}, sources: {} } };
    expect(identityLockSchema.safeParse(bad).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/locks.test.ts`
Expected: FAIL，无法解析 `./locks.js`。

- [ ] **Step 3: 实现 `locks.ts`**

```ts
import { z } from "zod";
import { anchorMigrationStatusSchema, semanticKeySchema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]+$/);

/** 需要隔离的迁移状态：这些状态下不得声称已解析到锚点。 */
const ISOLATED_STATUSES = new Set(["changed", "ambiguous", "missing"]);

export const anchorLockEntrySchema = z
  .object({
    resolvedAnchorIds: z.array(anchorIdSchema),
    resolvedDisplayRange: z.string().min(1).nullable(),
    status: anchorMigrationStatusSchema,
    sourceSha256: sha256Schema,
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (ISOLATED_STATUSES.has(entry.status) && entry.resolvedAnchorIds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${entry.status} 时不得保留 resolvedAnchorIds，必须隔离后由 Agent 修复`,
        path: ["resolvedAnchorIds"],
      });
    }
    if (!ISOLATED_STATUSES.has(entry.status) && entry.resolvedAnchorIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status=${entry.status} 必须至少解析到一个 anchorId`,
        path: ["resolvedAnchorIds"],
      });
    }
  });

export const anchorsLockSchema = z.record(semanticKeySchema, anchorLockEntrySchema);

const publishedKeyEntrySchema = z
  .object({
    status: z.enum(["active", "retired"]),
    firstPublishedManifestHash: sha256Schema,
  })
  .strict();

export const identityLockSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    publishedKeys: z
      .object({
        items: z.record(semanticKeySchema, publishedKeyEntrySchema),
        relations: z.record(semanticKeySchema, publishedKeyEntrySchema),
        sources: z.record(semanticKeySchema, publishedKeyEntrySchema),
        presentations: z.record(semanticKeySchema, publishedKeyEntrySchema),
      })
      .strict(),
  })
  .strict();

export type AnchorsLock = z.infer<typeof anchorsLockSchema>;
export type IdentityLock = z.infer<typeof identityLockSchema>;
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/locks.test.ts`
Expected: PASS，8 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./locks.js";`

```bash
git add packages/schema/src/locks.ts packages/schema/src/locks.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add anchor and identity lock contracts"
```

---

## Task 9：Schema — Canvas 语义预设与 MethodChain

对应规格 [§6.4 分组数据合同](../product/product-spec.md) 与 [§6.6.2](../product/product-spec.md)。Agent 只写语义部分；`positions` / `fitNodeIds` 是 Compiler 产物，属于 P0-D。

**Files:**
- Create: `packages/schema/src/refs.ts`
- Create: `packages/schema/src/presentation.ts`
- Test: `packages/schema/src/refs.test.ts`
- Test: `packages/schema/src/presentation.test.ts`

- [ ] **Step 0: 先实现 scoped ref 基础语法（规格「Collection scoped ref」小节）**

先写 `packages/schema/src/refs.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import {
  scopedNodeRefSchema,
  scopedEdgeRefSchema,
  scopedSourceRefSchema,
  scopedGroupRefSchema,
  parseScopedRef,
  RESERVED_COLLECTION_SCOPE,
} from "./refs.js";

describe("scoped refs", () => {
  it("accepts book scope and the reserved collection scope", () => {
    expect(scopedNodeRefSchema.parse("advantage/suspend-core-dispute")).toBeTruthy();
    expect(scopedNodeRefSchema.parse("collection/deadlock-combined-workflow")).toBeTruthy();
  });

  it("rejects unqualified refs — there is no implicit single-match resolution", () => {
    expect(scopedNodeRefSchema.safeParse("suspend-core-dispute").success).toBe(false);
  });

  it("rejects ordinal or non-kebab local keys", () => {
    for (const ref of ["advantage/A1", "advantage/Suspend", "advantage/a--b", "Advantage/x"]) {
      expect(scopedNodeRefSchema.safeParse(ref).success).toBe(false);
    }
  });

  it("forbids the collection scope for group refs", () => {
    expect(scopedGroupRefSchema.parse("advantage/preparation")).toBeTruthy();
    expect(scopedGroupRefSchema.safeParse("collection/preparation").success).toBe(false);
  });

  it("shares one syntax across node, edge and source refs", () => {
    for (const schema of [scopedNodeRefSchema, scopedEdgeRefSchema, scopedSourceRefSchema]) {
      expect(schema.safeParse("harvard/identify-interests").success).toBe(true);
    }
  });

  it("splits a ref into scope and local key", () => {
    expect(parseScopedRef("advantage/suspend-core-dispute")).toEqual({
      scope: "advantage",
      localKey: "suspend-core-dispute",
    });
    expect(parseScopedRef("collection/x").scope).toBe(RESERVED_COLLECTION_SCOPE);
  });
});
```

Run: `npx vitest run packages/schema/src/refs.test.ts` → FAIL。

实现 `packages/schema/src/refs.ts`：

```ts
import { z } from "zod";

/** `collection` 是保留 scope，不能作为 bookKey。见规格「Collection scoped ref」。 */
export const RESERVED_COLLECTION_SCOPE = "collection";

const LOCAL_KEY = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";

const scopedRefPattern = new RegExp(`^(?:${RESERVED_COLLECTION_SCOPE}|${LOCAL_KEY})/${LOCAL_KEY}$`);
const bookScopedRefPattern = new RegExp(`^${LOCAL_KEY}/${LOCAL_KEY}$`);

const message = "引用必须是 <scope>/<localKey>；不提供隐式解析，无限定引用一律失败";

/**
 * 四个 schema 共享语法但语义不同，分开导出以便字段级校验：
 * 语法合法的 edge ref 不得填入 nodeKeys。类型区分由 Compiler 的引用解析强制。
 */
export const scopedNodeRefSchema = z.string().regex(scopedRefPattern, message);
export const scopedEdgeRefSchema = z.string().regex(scopedRefPattern, message);
export const scopedSourceRefSchema = z.string().regex(scopedRefPattern, message);

/** 分组只能使用书籍 scope。 */
export const scopedGroupRefSchema = z
  .string()
  .regex(bookScopedRefPattern, "分组引用只能使用书籍 scope，不能使用 collection");

export type ScopedRefParts = { readonly scope: string; readonly localKey: string };

export function parseScopedRef(ref: string): ScopedRefParts {
  const separator = ref.indexOf("/");
  if (separator <= 0) throw new Error(`不是合法的 scoped ref：${ref}`);
  return { scope: ref.slice(0, separator), localKey: ref.slice(separator + 1) };
}
```

Run: `npx vitest run packages/schema/src/refs.test.ts` → PASS，6 tests。提交：

```bash
git add packages/schema/src/refs.ts packages/schema/src/refs.test.ts
git commit -m "feat(schema): add typed collection scoped refs"
```

后续步骤的 `presentation.ts` 从 `./refs.js` 导入这些 schema，不再自行定义。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { canvasSemanticPresetSchema, methodChainSchema } from "./presentation.js";

const bookColumnsPreset = {
  key: "breaking-deadlock",
  kind: "common-question",
  title: "如何打破谈判僵局？",
  reason: "两本示例书对同一问题给出不同回答路径。",
  priority: 1,
  requiredForRelease: true,
  grouping: {
    type: "book-columns",
    bookKeys: ["fixture-alpha", "fixture-beta"],
    ungrouped: {
      placement: "side-column",
      overrides: [{ match: "ai-synthesis", placement: "below-convergence" }],
    },
  },
  layout: "columns",
  focusNodeKeys: ["fixture-alpha/suspend-core-dispute"],
  highlightEdgeKeys: ["collection/suspend-supports-reframe"],
};

describe("canvasSemanticPresetSchema", () => {
  it("accepts a book-columns preset", () => {
    expect(canvasSemanticPresetSchema.parse(bookColumnsPreset)).toBeTruthy();
  });

  it("rejects mixing grouping variants", () => {
    const bad = {
      ...bookColumnsPreset,
      grouping: {
        type: "book-columns",
        bookKeys: ["fixture-alpha"],
        groupRefs: ["fixture-alpha/preparation"],
      },
    };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown ungrouped placement", () => {
    const bad = {
      ...bookColumnsPreset,
      grouping: { type: "book-columns", bookKeys: ["fixture-alpha"], ungrouped: { placement: "float" } },
    };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unqualified node reference", () => {
    const bad = { ...bookColumnsPreset, focusNodeKeys: ["suspend-core-dispute"] };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects compiler-owned position fields", () => {
    const bad = { ...bookColumnsPreset, positions: { "fixture-alpha/x": { x: 1, y: 2 } } };
    expect(canvasSemanticPresetSchema.safeParse(bad).success).toBe(false);
  });

  it("requires subject and at least two custom groups for layered presets", () => {
    const layered = {
      key: "influence-levels",
      kind: "layered",
      title: "影响层级",
      reason: "两本书讨论同一结果的不同尺度。",
      priority: 2,
      requiredForRelease: false,
      subject: "谈判结果",
      grouping: {
        type: "custom",
        groups: [
          { key: "organization", title: "组织与权限", order: 1, nodeKeys: ["fixture-beta/decision-authority"] },
          { key: "individual", title: "个人行为", order: 2, nodeKeys: ["fixture-alpha/suspend-core-dispute"] },
        ],
        ungrouped: { placement: "trailing-band", title: "其他" },
      },
      layout: "vertical-bands",
      focusNodeKeys: [],
      highlightEdgeKeys: [],
    };
    expect(canvasSemanticPresetSchema.parse(layered)).toBeTruthy();

    const { subject: _omitted, ...withoutSubject } = layered;
    expect(canvasSemanticPresetSchema.safeParse(withoutSubject).success).toBe(false);

    const oneGroup = { ...layered, grouping: { ...layered.grouping, groups: [layered.grouping.groups[0]!] } };
    expect(canvasSemanticPresetSchema.safeParse(oneGroup).success).toBe(false);
  });

  it("rejects duplicate custom group keys", () => {
    const dup = {
      ...bookColumnsPreset,
      kind: "multi-perspective",
      subject: "谈判力量",
      layout: "radial",
      grouping: {
        type: "custom",
        groups: [
          { key: "same", title: "视角一", order: 1, nodeKeys: ["fixture-alpha/a"] },
          { key: "same", title: "视角二", order: 2, nodeKeys: ["fixture-beta/b"] },
        ],
      },
    };
    expect(canvasSemanticPresetSchema.safeParse(dup).success).toBe(false);
  });
});

const chain = {
  type: "method-chain",
  key: "break-deadlock",
  title: "打破僵局",
  goal: "让停滞的谈判重新进入可协商状态",
  requiredForRelease: true,
  entryNodeKeys: ["fixture-alpha/suspend-core-dispute"],
  steps: [
    { nodeKey: "fixture-alpha/suspend-core-dispute", role: "method" },
    { nodeKey: "fixture-beta/reframe-position-as-interest", role: "action" },
  ],
  transitions: [
    {
      from: "fixture-alpha/suspend-core-dispute",
      to: "fixture-beta/reframe-position-as-interest",
      edgeKey: "collection/suspend-supports-reframe",
    },
  ],
  branches: [],
  phases: [],
};

describe("methodChainSchema", () => {
  it("accepts a two-step chain", () => {
    expect(methodChainSchema.parse(chain)).toBeTruthy();
  });

  it("rejects a transition endpoint that is not a step", () => {
    const bad = {
      ...chain,
      transitions: [{ from: "fixture-alpha/suspend-core-dispute", to: "fixture-beta/unknown", edgeKey: "collection/x" }],
    };
    expect(methodChainSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an entry node that is not a step", () => {
    const bad = { ...chain, entryNodeKeys: ["fixture-beta/not-a-step"] };
    expect(methodChainSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a cyclic chain", () => {
    const bad = {
      ...chain,
      transitions: [
        ...chain.transitions,
        {
          from: "fixture-beta/reframe-position-as-interest",
          to: "fixture-alpha/suspend-core-dispute",
          edgeKey: "collection/back-edge",
        },
      ],
    };
    const result = methodChainSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes("循环"))).toBe(true);
    }
  });

  it("rejects an empty goal", () => {
    expect(methodChainSchema.safeParse({ ...chain, goal: "" }).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/presentation.test.ts`
Expected: FAIL，无法解析 `./presentation.js`。

- [ ] **Step 3: 实现 `presentation.ts`**

```ts
import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import {
  scopedEdgeRefSchema,
  scopedGroupRefSchema,
  scopedNodeRefSchema,
} from "./refs.js";

export const ungroupedPlacementSchema = z.enum([
  "context-periphery",
  "trailing-band",
  "side-column",
  "below-convergence",
]);

export const ungroupedSchema = z
  .object({
    placement: ungroupedPlacementSchema,
    title: z.string().min(1).optional(),
    overrides: z
      .array(
        z
          .object({
            match: z.literal("ai-synthesis"),
            placement: ungroupedPlacementSchema,
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const customGroupSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    order: z.number().int().positive(),
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
  })
  .strict();

export const groupingSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("book-structure"),
      groupRefs: z.array(scopedGroupRefSchema).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("book-columns"),
      bookKeys: z.array(z.string().min(1)).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("custom"),
      groups: z.array(customGroupSchema).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
]);

export const canvasPresetKindSchema = z.enum([
  "full-graph",
  "common-question",
  "layered",
  "multi-perspective",
  "local-bridge",
]);

export const canvasLayoutSchema = z.enum(["containers", "columns", "vertical-bands", "radial"]);

/** 需要 subject 与至少两个自定义分组的预设种类。 */
const SUBJECT_REQUIRED = new Set(["layered", "multi-perspective"]);

export const canvasSemanticPresetSchema = z
  .object({
    key: semanticKeySchema,
    kind: canvasPresetKindSchema,
    title: z.string().min(1),
    reason: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    subject: z.string().min(1).optional(),
    grouping: groupingSchema,
    layout: canvasLayoutSchema,
    focusNodeKeys: z.array(scopedNodeRefSchema).default([]),
    highlightEdgeKeys: z.array(scopedEdgeRefSchema).default([]),
  })
  .strict()
  .superRefine((preset, ctx) => {
    if (SUBJECT_REQUIRED.has(preset.kind)) {
      if (!preset.subject) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${preset.kind} 预设必须声明 subject`,
          path: ["subject"],
        });
      }
      if (preset.grouping.type !== "custom" || preset.grouping.groups.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${preset.kind} 预设必须使用至少两个 custom 分组`,
          path: ["grouping"],
        });
      }
    }
    if (preset.grouping.type === "custom") {
      const seen = new Set<string>();
      for (const group of preset.grouping.groups) {
        if (seen.has(group.key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `分组 key 重复：${group.key}`,
            path: ["grouping", "groups"],
          });
        }
        seen.add(group.key);
      }
    }
  });

export const methodChainRoleSchema = z.enum(["principle", "judgment", "method", "action"]);

const branchSchema = z
  .object({
    when: z.string().min(1),
    fromNodeKey: scopedNodeRefSchema,
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
    edgeKeys: z.array(scopedEdgeRefSchema).default([]),
  })
  .strict();

const phaseSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
    collapsedByDefault: z.boolean(),
  })
  .strict();

/** 在有向图中检测环，返回 true 表示存在环。 */
function hasCycle(edges: ReadonlyArray<readonly [string, string]>): boolean {
  const outgoing = new Map<string, string[]>();
  for (const [from, to] of edges) {
    const list = outgoing.get(from) ?? [];
    list.push(to);
    outgoing.set(from, list);
  }
  const VISITING = 1;
  const DONE = 2;
  const state = new Map<string, number>();

  const walk = (node: string): boolean => {
    const current = state.get(node);
    if (current === VISITING) return true;
    if (current === DONE) return false;
    state.set(node, VISITING);
    for (const next of outgoing.get(node) ?? []) {
      if (walk(next)) return true;
    }
    state.set(node, DONE);
    return false;
  };

  for (const node of outgoing.keys()) {
    if (walk(node)) return true;
  }
  return false;
}

export const methodChainSchema = z
  .object({
    type: z.literal("method-chain"),
    key: semanticKeySchema,
    title: z.string().min(1),
    goal: z.string().min(1),
    requiredForRelease: z.boolean(),
    entryNodeKeys: z.array(scopedNodeRefSchema).min(1),
    steps: z
      .array(z.object({ nodeKey: scopedNodeRefSchema, role: methodChainRoleSchema }).strict())
      .min(1),
    transitions: z
      .array(
        z
          .object({
            from: scopedNodeRefSchema,
            to: scopedNodeRefSchema,
            edgeKey: scopedEdgeRefSchema,
          })
          .strict(),
      )
      .default([]),
    branches: z.array(branchSchema).default([]),
    phases: z.array(phaseSchema).default([]),
  })
  .strict()
  .superRefine((chain, ctx) => {
    const stepKeys = new Set(chain.steps.map((step) => step.nodeKey));
    const branchKeys = new Set(chain.branches.flatMap((branch) => branch.nodeKeys));
    const known = new Set([...stepKeys, ...branchKeys]);

    for (const entry of chain.entryNodeKeys) {
      if (!stepKeys.has(entry)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `入口节点不在 steps 中：${entry}`,
          path: ["entryNodeKeys"],
        });
      }
    }

    const edges: Array<[string, string]> = [];
    for (const transition of chain.transitions) {
      for (const endpoint of [transition.from, transition.to]) {
        if (!known.has(endpoint)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `转移端点不在 steps 或 branches 中：${endpoint}`,
            path: ["transitions"],
          });
        }
      }
      edges.push([transition.from, transition.to]);
    }

    for (const branch of chain.branches) {
      if (!known.has(branch.fromNodeKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `分支起点不在链路节点中：${branch.fromNodeKey}`,
          path: ["branches"],
        });
      }
      let previous = branch.fromNodeKey;
      for (const nodeKey of branch.nodeKeys) {
        edges.push([previous, nodeKey]);
        previous = nodeKey;
      }
    }

    if (hasCycle(edges)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "方法链的主链或分支存在循环依赖",
        path: ["transitions"],
      });
    }
  });

export type CanvasSemanticPreset = z.infer<typeof canvasSemanticPresetSchema>;
export type MethodChain = z.infer<typeof methodChainSchema>;
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/presentation.test.ts`
Expected: PASS，12 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./presentation.js";`

```bash
git add packages/schema/src/presentation.ts packages/schema/src/presentation.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add canvas preset and method chain contracts"
```

---

## Task 10：Schema — 运行时对象与 local-sources

对应规格 [§7.3](../product/product-spec.md) 与 [§8.7 发布输出与本地来源输出](../product/product-spec.md)。

**Files:**
- Create: `packages/schema/src/runtime.ts`
- Create: `packages/schema/src/local-source.ts`
- Test: `packages/schema/src/runtime.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { collectionSchema, bookSchema, distIndexSchema } from "./runtime.js";
import { localSourceBookIndexSchema, localSourceChapterSchema } from "./local-source.js";

const collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  slug: "fixture-collection",
  routeKey: "fixture-collection--f00001",
  contentLocale: "zh-CN",
  skillName: "fixture-collection",
  skillBrowsePath: "dist/skills/fixture-collection--f00001",
  bookKeys: ["fixture-alpha", "fixture-beta"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

describe("collectionSchema", () => {
  it("accepts a healthy collection", () => {
    expect(collectionSchema.parse(collection)).toBeTruthy();
  });

  it("accepts a degraded source maintenance status", () => {
    const degraded = {
      ...collection,
      sourceMaintenanceStatus: {
        state: "degraded",
        isolatedNodeCount: 3,
        messageKey: "collection.sourceChanged",
      },
    };
    expect(collectionSchema.parse(degraded)).toBeTruthy();
  });

  it("rejects confidence-shaped fields in the maintenance status", () => {
    const bad = {
      ...collection,
      sourceMaintenanceStatus: { state: "degraded", isolatedNodeCount: 3, messageKey: "k", confidence: 0.8 },
    };
    expect(collectionSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a routeKey without a short id", () => {
    expect(collectionSchema.safeParse({ ...collection, routeKey: "fixture-collection" }).success).toBe(false);
  });

  it("rejects machine-local build paths in the portable collection object", () => {
    expect(
      collectionSchema.safeParse({
        ...collection,
        sourceInputs: ["data/books"],
        sourceManifestPath: "compiled/collections/x/source-manifest.json",
      }).success,
    ).toBe(false);
  });

  it("accepts UUIDv7 but rejects UUIDv4", () => {
    expect(collectionSchema.safeParse({ ...collection, id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a" }).success).toBe(true);
    // v4：版本位为 4
    expect(collectionSchema.safeParse({ ...collection, id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" }).success).toBe(false);
    // variant 位非 [89ab]
    expect(collectionSchema.safeParse({ ...collection, id: "019c1e7a-4db2-7a68-1c37-12825b7b3c9a" }).success).toBe(false);
  });
});

describe("bookSchema", () => {
  it("requires a local source fingerprint for pairing", () => {
    const book = {
      key: "fixture-alpha",
      displayIndex: 1,
      title: "Fixture Alpha",
      author: "Fixture Author A",
      language: "zh-CN",
      focusSummary: "示例书 A 的关注点。",
      colorToken: "book-1",
      localSourceFingerprint: "lsrc_7f21a9",
    };
    expect(bookSchema.parse(book)).toBeTruthy();
    const { localSourceFingerprint: _omitted, ...withoutFingerprint } = book;
    expect(bookSchema.safeParse(withoutFingerprint).success).toBe(false);
    expect(bookSchema.safeParse({ ...book, sourceFile: "data/books/a.epub" }).success).toBe(false);
  });

  it("rejects a colorToken outside the six-book palette", () => {
    const bad = {
      key: "fixture-alpha",
      displayIndex: 1,
      title: "Fixture Alpha",
      author: "A",
      language: "zh-CN",
      focusSummary: "y",
      colorToken: "book-7",
      localSourceFingerprint: "lsrc_7f21a9",
    };
    expect(bookSchema.safeParse(bad).success).toBe(false);
  });
});

describe("distIndexSchema", () => {
  it("accepts a collection listing entry", () => {
    const index = {
      schemaVersion: 1,
      collections: [
        {
          routeKey: "fixture-collection--f00001",
          name: "Fixture Collection",
          bookCount: 2,
          presentationCount: 1,
          crossBookEdgeCount: 1,
          hasSkill: true,
        },
      ],
    };
    expect(distIndexSchema.parse(index)).toBeTruthy();
  });
});

describe("local sources", () => {
  it("accepts a book index that pairs by fingerprint", () => {
    const index = {
      bookKey: "fixture-alpha",
      localSourceFingerprint: "lsrc_7f21a9",
      chapters: [
        { chapterKey: "ch01", title: "Fixture Alpha 第一章", path: "chapters/ch01.json", sha256: "sha256:cccc" },
      ],
    };
    expect(localSourceBookIndexSchema.parse(index)).toBeTruthy();
  });

  it("rejects a compile-time availability boolean", () => {
    const bad = {
      bookKey: "fixture-alpha",
      localSourceFingerprint: "lsrc_7f21a9",
      chapters: [],
      available: true,
    };
    expect(localSourceBookIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a chapter shard with ordered paragraphs", () => {
    const chapter = {
      bookKey: "fixture-alpha",
      chapterKey: "ch01",
      title: "Fixture Alpha 第一章",
      paragraphs: [{ anchorId: "pa_alpha01", order: 1, text: "完整段落正文。" }],
    };
    expect(localSourceChapterSchema.parse(chapter)).toBeTruthy();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/runtime.test.ts`
Expected: FAIL，无法解析 `./runtime.js`。

- [ ] **Step 3: 实现 `runtime.ts`**

```ts
import { z } from "zod";

export const routeKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*--[a-z0-9]{6}$/, "routeKey 必须是 <slug>--<shortId>");

export const colorTokenSchema = z.enum([
  "book-1",
  "book-2",
  "book-3",
  "book-4",
  "book-5",
  "book-6",
]);

const sourceMaintenanceStatusSchema = z
  .object({
    state: z.literal("degraded"),
    isolatedNodeCount: z.number().int().nonnegative(),
    messageKey: z.string().min(1),
  })
  .strict();

export const collectionIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    "必须是 UUIDv7",
  );

export const collectionSchema = z
  .object({
    // 规格使用 UUIDv7。不用 z.string().uuid()：部分 Zod 版本的 uuid 正则只接受版本位
    // 1–5，会误拒 v7。这里显式约束版本位为 7、variant 为 [89ab]。
    id: collectionIdSchema,
    name: z.string().min(1),
    slug: z.string().min(1),
    routeKey: routeKeySchema,
    contentLocale: z.string().min(2),
    skillName: z.string().min(1),
    skillBrowsePath: z.string().min(1),
    bookKeys: z.array(z.string().min(1)).min(1),
    defaultCanvasPresetKey: z.string().min(1),
    sourceMaintenanceStatus: sourceMaintenanceStatusSchema.nullable(),
    schemaVersion: z.number().int().positive(),
  })
  .strict();

export const bookSchema = z
  .object({
    key: z.string().min(1),
    displayIndex: z.number().int().positive().max(6),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    focusSummary: z.string().min(1),
    colorToken: colorTokenSchema,
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
  })
  .strict();

export const distIndexSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    collections: z
      .array(
        z
          .object({
            routeKey: routeKeySchema,
            name: z.string().min(1),
            bookCount: z.number().int().positive(),
            presentationCount: z.number().int().nonnegative(),
            crossBookEdgeCount: z.number().int().nonnegative(),
            hasSkill: z.boolean(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type Collection = z.infer<typeof collectionSchema>;
export type Book = z.infer<typeof bookSchema>;
export type DistIndex = z.infer<typeof distIndexSchema>;
```

- [ ] **Step 4: 实现 `local-source.ts`**

```ts
import { z } from "zod";
import { anchorIdSchema } from "./source.js";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]+$/);

/**
 * 本地来源索引。刻意不含"是否可用"的编译期布尔值：
 * 浏览器必须以实际请求结果和逐书指纹判断当前环境是否可用。见规格 §8.7。
 */
export const localSourceBookIndexSchema = z
  .object({
    bookKey: z.string().min(1),
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
    chapters: z
      .array(
        z
          .object({
            chapterKey: z.string().min(1),
            title: z.string().min(1),
            path: z.string().regex(/^chapters\/[a-z0-9-]+\.json$/),
            sha256: sha256Schema,
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export const localSourceChapterSchema = z
  .object({
    bookKey: z.string().min(1),
    chapterKey: z.string().min(1),
    title: z.string().min(1),
    paragraphs: z
      .array(
        z
          .object({
            anchorId: anchorIdSchema,
            order: z.number().int().positive(),
            text: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const localSourceRootIndexSchema = z
  .object({
    books: z
      .array(
        z
          .object({
            bookKey: z.string().min(1),
            path: z.string().regex(/^books\/[a-z0-9-]+\/index\.json$/),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type LocalSourceBookIndex = z.infer<typeof localSourceBookIndexSchema>;
export type LocalSourceChapter = z.infer<typeof localSourceChapterSchema>;
```

- [ ] **Step 5: 运行确认通过**

Run: `npx vitest run packages/schema/src/runtime.test.ts`
Expected: PASS，10 tests。

- [ ] **Step 6: 导出并提交**

`packages/schema/src/index.ts` 追加：

```ts
export * from "./runtime.js";
export * from "./local-source.js";
```

```bash
git add packages/schema/src/runtime.ts packages/schema/src/local-source.ts packages/schema/src/runtime.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add runtime and local source contracts"
```

---

## Task 11：工具 — canonical JSON

对应规格 [§8.2 Parser fingerprint 与逐字节确定性](../product/product-spec.md)：canonical serialization、稳定排序、不写运行时间。

**Files:**
- Create: `packages/compiler/package.json`
- Create: `packages/compiler/tsconfig.json`
- Create: `packages/compiler/src/canonical-json.ts`
- Test: `packages/compiler/src/canonical-json.test.ts`

- [ ] **Step 1: 创建 compiler 包**

`packages/compiler/package.json`:

```json
{
  "name": "@bkg/compiler",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/cli.ts",
  "dependencies": {
    "@bkg/schema": "*",
    "zod": "^3.24.0"
  }
}
```

`packages/compiler/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist" },
  "include": ["src"],
  "references": [{ "path": "../schema" }]
}
```

- [ ] **Step 2: 写失败测试**

`packages/compiler/src/canonical-json.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { canonicalJson } from "./canonical-json.js";

describe("canonicalJson", () => {
  it("produces identical output regardless of key insertion order", () => {
    const a = { b: 1, a: 2, c: { z: 1, y: 2 } };
    const b = { c: { y: 2, z: 1 }, a: 2, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("sorts keys recursively", () => {
    expect(canonicalJson({ b: { d: 1, c: 2 }, a: 3 })).toBe('{"a":3,"b":{"c":2,"d":1}}');
  });

  it("preserves array order", () => {
    expect(canonicalJson({ list: [3, 1, 2] })).toBe('{"list":[3,1,2]}');
  });

  it("emits no incidental whitespace", () => {
    expect(canonicalJson({ a: 1 })).not.toContain(" ");
  });

  it("throws on undefined values so fields are never silently dropped", () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(/undefined/);
  });

  it("throws on non-finite numbers", () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/有限数值/);
  });

  it("keeps null values", () => {
    expect(canonicalJson({ a: null })).toBe('{"a":null}');
  });

  it("appends a trailing newline when writing files", () => {
    expect(canonicalJsonFile({ a: 1 })).toBe('{"a":1}\n');
  });
});

import { canonicalJsonFile } from "./canonical-json.js";
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run packages/compiler/src/canonical-json.test.ts`
Expected: FAIL，无法解析 `./canonical-json.js`。

- [ ] **Step 4: 实现 `canonical-json.ts`**

```ts
/**
 * 确定性 JSON 序列化：递归键排序、无多余空白、拒绝会导致静默丢字段的值。
 * 所有落盘产物必须经过这里，见规格 §8.2。
 */
function normalize(value: unknown, path: string): unknown {
  if (value === undefined) {
    throw new TypeError(`canonicalJson: ${path} 是 undefined，会被静默丢弃`);
  }
  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError(`canonicalJson: ${path} 是不可序列化的 ${typeof value}`);
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new TypeError(`canonicalJson: ${path} 必须是有限数值`);
  }
  if (value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item, index) => normalize(item, `${path}[${index}]`));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = normalize(record[key], `${path}.${key}`);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value, "$"));
}

/** 落盘用：canonical JSON 加一个结尾换行，便于 git diff。 */
export function canonicalJsonFile(value: unknown): string {
  return `${canonicalJson(value)}\n`;
}
```

- [ ] **Step 5: 整理测试的 import 并运行**

把测试文件底部的 `import { canonicalJsonFile } ...` 合并到顶部 import 语句：

```ts
import { canonicalJson, canonicalJsonFile } from "./canonical-json.js";
```

Run: `npx vitest run packages/compiler/src/canonical-json.test.ts`
Expected: PASS，8 tests。

- [ ] **Step 6: 提交**

```bash
git add packages/compiler/
git commit -m "feat(compiler): add deterministic canonical json serializer"
```

---

## Task 12：工具 — grapheme 计数与摘录预算

对应规格 [§7.3 摘录预算](../product/product-spec.md)：按 Unicode grapheme cluster 计数，
优先在段落或句子边界截断；预算内没有自然边界时按 grapheme 上限硬截断并显示省略标记。

**Files:**
- Create: `packages/schema/src/graphemes.ts`
- Create: `packages/schema/src/excerpt-policy.ts`
- Create: `packages/schema/src/excerpt-registry.ts`
- Modify: `packages/schema/src/knowledge.ts:` 跨书 explanation 长度校验
- Modify: `packages/schema/src/book-map.ts:` `quoteHint` 长度校验
- Modify: `packages/schema/src/source.ts:` `SourceSpan.quote` 长度校验
- Test: `packages/schema/src/graphemes.test.ts`
- Test: `packages/schema/src/excerpt-registry.test.ts`

> 放在 `@bkg/schema` 而不是 compiler：Schema 自身的长度校验需要它，compiler 从
> `@bkg/schema` 导入即可，避免反向依赖。

- [ ] **Step 1: 写失败测试**

创建 `packages/schema/src/graphemes.test.ts`，内容如下。

```ts
import { describe, expect, it } from "vitest";
import { countGraphemes, truncateToGraphemeBudget } from "./graphemes.js";

describe("countGraphemes", () => {
  it("counts CJK characters one by one", () => {
    expect(countGraphemes("暂时搁置核心争议")).toBe(8);
  });

  it("counts a combining sequence as one grapheme", () => {
    expect(countGraphemes("é")).toBe(1);
    expect(countGraphemes("é")).toBe(1);
  });

  it("counts an emoji with modifiers as one grapheme", () => {
    expect(countGraphemes("👩🏽‍🚀")).toBe(1);
    expect("👩🏽‍🚀".length).toBeGreaterThan(1);
  });
});

describe("truncateToGraphemeBudget", () => {
  it("returns short text unchanged", () => {
    expect(truncateToGraphemeBudget("很短。", 10)).toBe("很短。");
  });

  it("cuts at the last sentence boundary inside the budget", () => {
    const text = "第一句话。第二句话。第三句话。";
    const result = truncateToGraphemeBudget(text, 12);
    expect(result).toBe("第一句话。第二句话。…");
    expect(countGraphemes(result)).toBeLessThanOrEqual(12);
  });

  it("cuts at the budget when no sentence boundary exists", () => {
    const text = "字".repeat(50);
    const result = truncateToGraphemeBudget(text, 10);
    expect(result).toBe(`${"字".repeat(9)}…`);
    expect(countGraphemes(result)).toBe(10);
  });

  it("never exceeds the budget", () => {
    const text = "很长的一段话。".repeat(30);
    for (const budget of [1, 2, 5, 20, 77]) {
      expect(countGraphemes(truncateToGraphemeBudget(text, budget))).toBeLessThanOrEqual(budget);
    }
  });

  it("handles ascii sentence enders", () => {
    expect(truncateToGraphemeBudget("First one. Second one. Third.", 15)).toBe("First one.…");
  });

  it("rejects a non-positive budget", () => {
    expect(() => truncateToGraphemeBudget("abc", 0)).toThrow(RangeError);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/graphemes.test.ts`
Expected: FAIL，无法解析 `./graphemes.js`。

- [ ] **Step 3: 实现 `packages/schema/src/graphemes.ts`**

```ts
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** 自然句子边界；找不到时才退回严格的 grapheme 预算末尾。 */
const SENTENCE_ENDERS = new Set(["。", "！", "？", ".", "!", "?", "…"]);

const ELLIPSIS = "…";

export function countGraphemes(text: string): number {
  let count = 0;
  for (const _segment of segmenter.segment(text)) count += 1;
  return count;
}

function toClusters(text: string): string[] {
  return Array.from(segmenter.segment(text), (entry) => entry.segment);
}

/**
 * 按 grapheme 预算截断，优先在句子边界切分，并追加省略标记。
 * 返回值的 grapheme 数量保证不超过 maxGraphemes。见规格 §7.3 摘录预算。
 */
export function truncateToGraphemeBudget(text: string, maxGraphemes: number): string {
  if (!Number.isInteger(maxGraphemes) || maxGraphemes <= 0) {
    throw new RangeError("maxGraphemes 必须是正整数");
  }
  const clusters = toClusters(text);
  if (clusters.length <= maxGraphemes) return text;

  const budget = maxGraphemes - 1; // 为省略标记预留一个 grapheme
  if (budget === 0) return ELLIPSIS;

  let lastSentenceEnd = -1;
  for (let index = 0; index < budget; index += 1) {
    if (SENTENCE_ENDERS.has(clusters[index]!)) lastSentenceEnd = index;
  }

  const cut = lastSentenceEnd >= 0 ? lastSentenceEnd + 1 : budget;
  return clusters.slice(0, cut).join("").trimEnd() + ELLIPSIS;
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/graphemes.test.ts`
Expected: PASS，9 tests。

- [ ] **Step 5: 实现 `excerpt-policy.ts`**

`packages/schema/src/excerpt-policy.ts`:

```ts
import { z } from "zod";

/** 可携带摘录预算。只进入 Compiler/publication fingerprint，不进入 Parser fingerprint。 */
export const portableExcerptPolicySchema = z
  .object({
    quoteHintMaxGraphemes: z.number().int().positive(),
    sourceSpanQuoteMaxGraphemes: z.number().int().positive(),
    skillQuoteMaxGraphemesPerSource: z.number().int().positive(),
    portableQuoteMaxRatioPerBook: z.number().positive().max(1),
    portableQuoteMaxGraphemesPerBook: z.number().int().positive(),
  })
  .strict()
  .refine(
    (policy) =>
      policy.sourceSpanQuoteMaxGraphemes === policy.skillQuoteMaxGraphemesPerSource,
    {
      message: "V1 的 UI 与 Skill 必须复用同一 canonical quote 预算",
      path: ["skillQuoteMaxGraphemesPerSource"],
    },
  );

export const DEFAULT_PORTABLE_EXCERPT_POLICY: PortableExcerptPolicy = {
  quoteHintMaxGraphemes: 100,
  sourceSpanQuoteMaxGraphemes: 150,
  skillQuoteMaxGraphemesPerSource: 150,
  portableQuoteMaxRatioPerBook: 0.02,
  portableQuoteMaxGraphemesPerBook: 20_000,
};

export type PortableExcerptPolicy = z.infer<typeof portableExcerptPolicySchema>;
```

- [ ] **Step 6: 定义 portable excerpt registry Schema**

`packages/schema/src/excerpt-registry.ts`：

```ts
import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { anchorIdSchema } from "./source.js";

export const portableExcerptRegistryEntrySchema = z
  .object({
    excerptKey: z.string().regex(/^ex_[a-f0-9]{12}$/),
    sourceKeys: z.array(z.string().min(1)).min(1),
    bookKey: z.string().min(1),
    anchorIds: z.array(anchorIdSchema).min(1),
    normalizedTextHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    quote: z.string().min(1),
    graphemeCount: z.number().int().positive(),
    usedBy: z.array(z.string().min(1)).min(1),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.graphemeCount !== countGraphemes(entry.quote)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "graphemeCount 必须等于 canonical quote 的实际 grapheme 数",
        path: ["graphemeCount"],
      });
    }
    if (new Set(entry.usedBy).size !== entry.usedBy.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "usedBy 不得重复",
        path: ["usedBy"],
      });
    }
    if (new Set(entry.sourceKeys).size !== entry.sourceKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sourceKeys 不得重复",
        path: ["sourceKeys"],
      });
    }
  });

export const portableExcerptBookRegistrySchema = z
  .object({
    bookKey: z.string().min(1),
    normalizedBodyGraphemeCount: z.number().int().positive(),
    maxPortableGraphemes: z.number().int().nonnegative(),
    totalUniqueGraphemes: z.number().int().nonnegative(),
    entries: z.array(portableExcerptRegistryEntrySchema),
  })
  .strict()
  .superRefine((book, ctx) => {
    const actualTotal = book.entries.reduce((total, entry) => total + entry.graphemeCount, 0);
    if (book.totalUniqueGraphemes !== actualTotal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "totalUniqueGraphemes 必须等于唯一 entries 的 graphemeCount 之和",
        path: ["totalUniqueGraphemes"],
      });
    }
    for (const [index, entry] of book.entries.entries()) {
      if (entry.bookKey !== book.bookKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "registry entry 的 bookKey 必须与所属 book registry 相同",
          path: ["entries", index, "bookKey"],
        });
      }
    }
    const excerptKeys = book.entries.map((entry) => entry.excerptKey);
    if (new Set(excerptKeys).size !== excerptKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "同一本书内的 excerptKey 不得重复",
        path: ["entries"],
      });
    }
  });

export const portableExcerptRegistrySchema = z
  .object({
    schemaVersion: z.literal(1),
    publicationFingerprint: z.string().min(1),
    books: z.array(portableExcerptBookRegistrySchema),
  })
  .strict()
  .superRefine((registry, ctx) => {
    const bookKeys = registry.books.map((book) => book.bookKey);
    if (new Set(bookKeys).size !== bookKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "portable excerpt registry 的 bookKey 不得重复",
        path: ["books"],
      });
    }
  });

export type PortableExcerptRegistry = z.infer<typeof portableExcerptRegistrySchema>;
```

测试至少覆盖：

- registry 接受两个出口复用同一 canonical quote；
- `graphemeCount` 与 `quote` 的实际 grapheme 数不一致时失败；
- `usedBy` 重复时失败；
- 相同 source span 不通过多个 `usedBy` 重复增加 `totalUniqueGraphemes`。
- `totalUniqueGraphemes` 与 entries 求和不一致时失败；
- entry 的 `bookKey` 与所属 book registry 不一致时失败；
- 重复 `excerptKey` 或重复 book registry 时失败。

`graphemeCount` 一致性和 `usedBy` 唯一性使用 `superRefine` 实现，调用
`countGraphemes(entry.quote)`，不能使用 `String.length`。

P0-A 的 synthetic fixture 很短，来源切片可能占正文比例超过 2%。本阶段只固化并投影
`maxPortableGraphemes` 与 `totalUniqueGraphemes`，不把 synthetic fixture 当成可发布书籍。
`totalUniqueGraphemes > maxPortableGraphemes` 的发布阻断由 P0-D3 实现并使用真实书籍测试；
不能为了让 fixture 通过而提高产品默认比例。

Run: `npx vitest run packages/schema/src/excerpt-registry.test.ts`  
Expected: PASS，7 tests。

- [ ] **Step 7: 把 Task 5 与 Task 7 的临时计数替换为 grapheme 计数**

`packages/schema/src/knowledge.ts` 顶部加 `import { countGraphemes } from "./graphemes.js";`，并把：

```ts
if ([...edge.explanation].length > CROSS_BOOK_EXPLANATION_MAX) {
```

改为：

```ts
if (countGraphemes(edge.explanation) > CROSS_BOOK_EXPLANATION_MAX) {
```

`packages/schema/src/book-map.ts` 顶部加同一条 import，并把：

```ts
.refine((value) => [...value.quoteHint].length <= QUOTE_HINT_MAX, {
```

改为：

```ts
.refine((value) => countGraphemes(value.quoteHint) <= QUOTE_HINT_MAX, {
```

同时把 `QUOTE_HINT_MAX` 的定义改为引用统一策略：

```ts
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";

const QUOTE_HINT_MAX = DEFAULT_PORTABLE_EXCERPT_POLICY.quoteHintMaxGraphemes;
```

`packages/schema/src/source.ts` 使用
`DEFAULT_PORTABLE_EXCERPT_POLICY.sourceSpanQuoteMaxGraphemes` 和 `countGraphemes()` 校验
`SourceSpan.quote`；`source.test.ts` 增加 151-grapheme 引文被拒绝的测试。该限制只作用于
可携带 SourceSpan，不作用于 `local-sources` 的完整段落。

- [ ] **Step 8: 全量运行**

Run: `npm test`
Expected: 全部 PASS。

- [ ] **Step 9: 导出并提交**

`packages/schema/src/index.ts` 追加：

```ts
export * from "./graphemes.js";
export * from "./excerpt-policy.js";
export * from "./excerpt-registry.js";
```

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(schema): add grapheme counting and excerpt policy"
```

---

## Task 13：工具 — 确定性 UID 派生与碰撞检测

对应规格 [§7.2](../product/product-spec.md)：ID 只由作用域和语义 key 生成，不使用来源锚点、标题、类型或显示顺序。

**Files:**
- Create: `packages/compiler/src/ids.ts`
- Test: `packages/compiler/src/ids.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { deriveNodeId, deriveEdgeId, assertNoIdCollisions } from "./ids.js";

describe("deriveNodeId", () => {
  it("is deterministic", () => {
    expect(deriveNodeId("fixture-alpha", "suspend-core-dispute")).toBe(
      deriveNodeId("fixture-alpha", "suspend-core-dispute"),
    );
  });

  it("matches the n_<hex6> shape", () => {
    expect(deriveNodeId("fixture-alpha", "suspend-core-dispute")).toMatch(/^n_[0-9a-f]{6}$/);
  });

  it("separates scopes so the same key in two books differs", () => {
    expect(deriveNodeId("fixture-alpha", "same-key")).not.toBe(deriveNodeId("fixture-beta", "same-key"));
  });

  it("does not depend on title, type or order", () => {
    // 只有两个入参，签名本身即保证。这里锁定签名不被扩展。
    expect(deriveNodeId.length).toBe(2);
  });
});

describe("deriveEdgeId", () => {
  it("matches the e_<hex6> shape and differs from node ids", () => {
    expect(deriveEdgeId("fixture-alpha", "a-before-b")).toMatch(/^e_[0-9a-f]{6}$/);
    expect(deriveEdgeId("fixture-alpha", "x").slice(2)).not.toBe(deriveNodeId("fixture-alpha", "x").slice(2));
  });
});

describe("assertNoIdCollisions", () => {
  it("passes when all ids are distinct", () => {
    expect(() => assertNoIdCollisions([
      { id: "n_aaaaaa", source: "fixture-alpha/a" },
      { id: "n_bbbbbb", source: "fixture-alpha/b" },
    ])).not.toThrow();
  });

  it("names both colliding sources", () => {
    expect(() => assertNoIdCollisions([
      { id: "n_aaaaaa", source: "fixture-alpha/a" },
      { id: "n_aaaaaa", source: "fixture-beta/b" },
    ])).toThrow(/fixture-alpha\/a.*fixture-beta\/b/s);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/ids.test.ts`
Expected: FAIL，无法解析 `./ids.js`。

- [ ] **Step 3: 实现 `ids.ts`**

```ts
import { createHash } from "node:crypto";

const SHORT_ID_LENGTH = 6;

function shortHash(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, SHORT_ID_LENGTH);
}

/**
 * 节点 ID 只由作用域与语义 item key 决定。
 * scope 为书内节点的 bookKey，或 Collection 层综合节点的 collectionId。见规格 §7.2。
 */
export function deriveNodeId(scope: string, itemKey: string): string {
  return `n_${shortHash(`node:${scope}:${itemKey}`)}`;
}

/** 边 ID 只由作用域与语义 relation key 决定。 */
export function deriveEdgeId(scope: string, relationKey: string): string {
  return `e_${shortHash(`edge:${scope}:${relationKey}`)}`;
}

export type IdentifiedEntry = { readonly id: string; readonly source: string };

/** 短 hash 有碰撞可能，编译时必须显式检查而不是假设不会发生。 */
export function assertNoIdCollisions(entries: readonly IdentifiedEntry[]): void {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const previous = seen.get(entry.id);
    if (previous !== undefined) {
      throw new Error(
        `ID 碰撞：${entry.id}\n  已占用：${previous}\n  冲突来源：${entry.source}\n` +
          `请重命名其中一个语义 key。`,
      );
    }
    seen.set(entry.id, entry.source);
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/compiler/src/ids.test.ts`
Expected: PASS，7 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src/ids.ts packages/compiler/src/ids.test.ts
git commit -m "feat(compiler): add deterministic id derivation with collision detection"
```

---

## Task 14：工具 — localSourceFingerprint

对应规格 [§8.7 逐书版本配对](../product/product-spec.md)：`hash(source SHA-256, Parser fingerprint, Book Package schema version, chapters.json hash, paragraph shards manifest hash)`。

**Files:**
- Create: `packages/compiler/src/fingerprint.ts`
- Test: `packages/compiler/src/fingerprint.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { hashCanonical, computeShardsManifestHash, computeLocalSourceFingerprint } from "./fingerprint.js";

const input = {
  sourceSha256: "sha256:aaaa",
  parserFingerprint: "parser_fixture0",
  bookPackageSchemaVersion: 1,
  chaptersHash: "sha256:bbbb",
  shardsManifestHash: "sha256:cccc",
};

describe("hashCanonical", () => {
  it("is stable across key order", () => {
    expect(hashCanonical({ a: 1, b: 2 })).toBe(hashCanonical({ b: 2, a: 1 }));
  });

  it("returns a sha256-prefixed digest", () => {
    expect(hashCanonical({ a: 1 })).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("computeShardsManifestHash", () => {
  it("ignores input ordering by sorting on path", () => {
    const a = [
      { path: "chapters/ch01.json", sha256: "sha256:1" },
      { path: "chapters/ch02.json", sha256: "sha256:2" },
    ];
    expect(computeShardsManifestHash(a)).toBe(computeShardsManifestHash([...a].reverse()));
  });

  it("changes when a shard content hash changes", () => {
    const a = [{ path: "chapters/ch01.json", sha256: "sha256:1" }];
    const b = [{ path: "chapters/ch01.json", sha256: "sha256:2" }];
    expect(computeShardsManifestHash(a)).not.toBe(computeShardsManifestHash(b));
  });
});

describe("computeLocalSourceFingerprint", () => {
  it("matches the lsrc_ shape and is deterministic", () => {
    const value = computeLocalSourceFingerprint(input);
    expect(value).toMatch(/^lsrc_[0-9a-f]{12}$/);
    expect(computeLocalSourceFingerprint(input)).toBe(value);
  });

  it("changes when the parser fingerprint changes", () => {
    expect(computeLocalSourceFingerprint({ ...input, parserFingerprint: "parser_other" })).not.toBe(
      computeLocalSourceFingerprint(input),
    );
  });

  it("changes when the shards manifest changes", () => {
    expect(computeLocalSourceFingerprint({ ...input, shardsManifestHash: "sha256:dddd" })).not.toBe(
      computeLocalSourceFingerprint(input),
    );
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/fingerprint.test.ts`
Expected: FAIL，无法解析 `./fingerprint.js`。

- [ ] **Step 3: 实现 `fingerprint.ts`**

```ts
import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.js";

export function hashCanonical(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalJson(value), "utf8").digest("hex")}`;
}

export type ShardEntry = { readonly path: string; readonly sha256: string };

/** 由稳定排序的章节文件路径与内容 hash 计算，不含生成时间或机器路径。见规格 §8.7。 */
export function computeShardsManifestHash(shards: readonly ShardEntry[]): string {
  const sorted = [...shards]
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((shard) => ({ path: shard.path, sha256: shard.sha256 }));
  return hashCanonical(sorted);
}

export type LocalSourceFingerprintInput = {
  readonly sourceSha256: string;
  readonly parserFingerprint: string;
  readonly bookPackageSchemaVersion: number;
  readonly chaptersHash: string;
  readonly shardsManifestHash: string;
};

/** 逐书版本配对指纹。发布数据与本地来源必须写入同一值。 */
export function computeLocalSourceFingerprint(input: LocalSourceFingerprintInput): string {
  const digest = hashCanonical({
    sourceSha256: input.sourceSha256,
    parserFingerprint: input.parserFingerprint,
    bookPackageSchemaVersion: input.bookPackageSchemaVersion,
    chaptersHash: input.chaptersHash,
    shardsManifestHash: input.shardsManifestHash,
  });
  return `lsrc_${digest.slice("sha256:".length, "sha256:".length + 12)}`;
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/compiler/src/fingerprint.test.ts`
Expected: PASS，7 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src/fingerprint.ts packages/compiler/src/fingerprint.test.ts
git commit -m "feat(compiler): add local source fingerprint computation"
```

---

## Task 15：Schema — Collection 级策展合同

Task 7 覆盖了书级 `book-map.yaml`；Collection 级的 `collection.yaml` 与 `connections.yaml` 还没有合同。对应规格 [§8.5](../product/product-spec.md)（`releasePolicy`、`requiredForRelease`）与 [§7.3 KnowledgeEdge](../product/product-spec.md)（跨书 explanation 增量价值）。

**Files:**
- Create: `packages/schema/src/collection-curation.ts`
- Test: `packages/schema/src/collection-curation.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { collectionCurationSchema, connectionsSchema } from "./collection-curation.js";

const collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  skill_name: "fixture-collection",
  slug: "fixture-collection",
  contentLocale: "zh-CN",
  bookKeys: ["fixture-alpha", "fixture-beta"],
  defaultCanvasPresetKey: "full-graph",
  releasePolicy: { minNodeCount: 2, minCrossBookEdgeCount: 1 },
};

describe("collectionCurationSchema", () => {
  it("accepts a two-book collection", () => {
    expect(collectionCurationSchema.parse(collection)).toBeTruthy();
  });

  it("requires slug to equal skill_name", () => {
    const bad = { ...collection, slug: "something-else" };
    const result = collectionCurationSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("slug 必须等于 skill_name");
    }
  });

  it("rejects a negative release threshold", () => {
    const bad = { ...collection, releasePolicy: { minNodeCount: -1, minCrossBookEdgeCount: 0 } };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate book keys", () => {
    const bad = { ...collection, bookKeys: ["fixture-alpha", "fixture-alpha"] };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });
});

const connections = {
  connections: [
    {
      key: "suspend-supports-reframe",
      title: "如何打破僵局",
      from: "fixture-alpha/suspend-core-dispute",
      to: "fixture-beta/reframe-position-as-interest",
      type: "complementary_combination",
      explanation:
        "前者让停滞的对话恢复推进，后者提供推进后重新定义争议的方法；只用前者会在恢复后回到原争议。",
      evidenceSourceRefs: [
        "fixture-alpha/deadlock-peripheral-issues",
        "fixture-beta/position-vs-interest",
      ],
    },
  ],
};

describe("connectionsSchema", () => {
  it("accepts a cross-book connection", () => {
    expect(connectionsSchema.parse(connections)).toBeTruthy();
  });

  it("rejects endpoints in the same book", () => {
    const bad = {
      connections: [
        {
          ...connections.connections[0]!,
          to: "fixture-alpha/another-item",
        },
      ],
    };
    const result = connectionsSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("必须连接不同书籍");
    }
  });

  it("rejects a structural relation type across books", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, type: "followed_by" }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects fewer than two evidence sources", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, evidenceSourceRefs: ["fixture-alpha/x"] }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an explanation longer than 500 graphemes", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, explanation: "字".repeat(501) }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/schema/src/collection-curation.test.ts`
Expected: FAIL，无法解析 `./collection-curation.js`。

- [ ] **Step 3: 实现 `collection-curation.ts`**

```ts
import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema, semanticRelationTypeSchema } from "./primitives.js";
import {
  RESERVED_COLLECTION_SCOPE,
  parseScopedRef,
  scopedNodeRefSchema,
  scopedSourceRefSchema,
} from "./refs.js";

const CROSS_BOOK_EXPLANATION_MAX = 500;

export const collectionCurationSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    name: z.string().min(1),
    skill_name: semanticKeySchema,
    slug: semanticKeySchema,
    contentLocale: z.string().min(2),
    bookKeys: z.array(z.string().min(1)).min(1),
    defaultCanvasPresetKey: semanticKeySchema,
    releasePolicy: z
      .object({
        minNodeCount: z.number().int().nonnegative(),
        minCrossBookEdgeCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
  .superRefine((collection, ctx) => {
    if (collection.slug !== collection.skill_name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "slug 必须等于 skill_name",
        path: ["slug"],
      });
    }
    if (new Set(collection.bookKeys).size !== collection.bookKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "bookKeys 不得重复",
        path: ["bookKeys"],
      });
    }
  });

/** 跨书连接。类型域刻意只用 SemanticRelationType：结构关系不得跨书。见规格 §2.3.2。 */
export const connectionSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    from: scopedNodeRefSchema,
    to: scopedNodeRefSchema,
    type: semanticRelationTypeSchema,
    explanation: z.string().min(1),
    evidenceSourceRefs: z.array(scopedSourceRefSchema).min(2, "跨书关系必须引用两端来源"),
    recommendedPresetKey: semanticKeySchema.optional(),
  })
  .strict()
  .superRefine((connection, ctx) => {
    const { scope: fromBook } = parseScopedRef(connection.from);
    const { scope: toBook } = parseScopedRef(connection.to);
    for (const [scope, path] of [[fromBook, "from"], [toBook, "to"]] as const) {
      if (scope === RESERVED_COLLECTION_SCOPE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "connections.yaml 的端点必须是书籍节点，不能是 collection 综合节点",
          path: [path],
        });
      }
    }
    if (fromBook === toBook) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "connections.yaml 中的关系必须连接不同书籍",
        path: ["to"],
      });
    }
    if (countGraphemes(connection.explanation) > CROSS_BOOK_EXPLANATION_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 不超过 ${CROSS_BOOK_EXPLANATION_MAX} 个 grapheme`,
        path: ["explanation"],
      });
    }
  });

export const connectionsSchema = z
  .object({ connections: z.array(connectionSchema).default([]) })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const connection of file.connections) {
      if (seen.has(connection.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `connection key 重复：${connection.key}`,
          path: ["connections"],
        });
      }
      seen.add(connection.key);
    }
  });

export type CollectionCuration = z.infer<typeof collectionCurationSchema>;
export type Connection = z.infer<typeof connectionSchema>;
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/schema/src/collection-curation.test.ts`
Expected: PASS，9 tests。

- [ ] **Step 5: 导出并提交**

`packages/schema/src/index.ts` 追加 `export * from "./collection-curation.js";`

```bash
git add packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git commit -m "feat(schema): add collection-level curation contracts"
```

---

## Task 16：最小 synthetic fixture

对应规格 [§3.4](../product/product-spec.md)：独立存放、明确标记 `dataOrigin: synthetic_fixture`、不进入正式构建。

**Files:**
- Create: `fixtures/ui/minimal/fixture.json`
- Create: `fixtures/ui/minimal/compiled/books/fixture-alpha/{manifest,chapters,anchors}.json`、`paragraphs.jsonl`
- Create: `fixtures/ui/minimal/compiled/books/fixture-beta/{manifest,chapters,anchors}.json`、`paragraphs.jsonl`
- Create: `fixtures/ui/minimal/curation/books/fixture-{alpha,beta}/book-map.yaml`
- Create: `fixtures/ui/minimal/curation/books/fixture-{alpha,beta}/anchors.lock.json`
- Create: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/{collection.yaml,connections.yaml}`

- [ ] **Step 1: 安装 YAML 解析依赖**

```bash
npm install yaml --workspace @bkg/compiler
```

- [ ] **Step 2: 创建 fixture 标记**

`fixtures/ui/minimal/fixture.json`:

```json
{
  "dataOrigin": "synthetic_fixture",
  "schemaVersion": 1,
  "routeKey": "fixture-collection--f00001",
  "description": "最小数据合同 fixture。内容为占位文本，不来自任何真实书籍，不用于验证来源追溯。"
}
```

- [ ] **Step 3: 创建 fixture-alpha 的 Book Package**

`compiled/books/fixture-alpha/manifest.json`:

```json
{
  "bookKey": "fixture-alpha",
  "title": "Fixture Alpha",
  "author": "Fixture Author A",
  "language": "zh-CN",
  "sourceFile": "fixtures/ui/minimal/books/fixture-alpha.txt",
  "sourceSha256": "sha256:aaaa1111",
  "parserFingerprint": "parser_fixture0",
  "bookPackageSchemaVersion": 1,
  "sourceGranularity": "paragraph",
  "traceabilityStatus": "ready",
  "contentType": "text"
}
```

`compiled/books/fixture-alpha/chapters.json`:

```json
{
  "bookKey": "fixture-alpha",
  "chapters": [
    {
      "chapterKey": "ch01",
      "title": "Fixture Alpha 第一章",
      "order": 1,
      "anchorIds": ["pa_alpha01", "pa_alpha02", "pa_alpha03"]
    }
  ]
}
```

`compiled/books/fixture-alpha/paragraphs.jsonl`（每行一条，结尾换行）:

```text
{"anchorId":"pa_alpha01","chapterKey":"ch01","order":1,"text":"占位段落 A1：当主要议题无法推进时，先转向外围议题。"}
{"anchorId":"pa_alpha02","chapterKey":"ch01","order":2,"text":"占位段落 A2：外围议题达成一致后，再回到主要议题。"}
{"anchorId":"pa_alpha03","chapterKey":"ch01","order":3,"text":"占位段落 A3：重新开始时应先确认双方仍在同一议题上。"}
```

> 三段而非两段，是为了让同一章内的两个 source label 拥有**互不相同**的锚点范围
> （`p1–p2` 与 `p3`）。否则 fixture 无法验证「一个章节内多个来源」这条合同。

`compiled/books/fixture-alpha/anchors.json`:

```json
{
  "bookKey": "fixture-alpha",
  "anchors": [
    {
      "anchorId": "pa_alpha01",
      "spineHref": "fixture/ch01.xhtml",
      "fragment": null,
      "textHash": "sha256:a1a1",
      "occurrenceIndexAmongSameHash": 0,
      "previousHash": null,
      "nextHash": "sha256:a2a2",
      "chapterKey": "ch01",
      "paragraphOrder": 1
    },
    {
      "anchorId": "pa_alpha02",
      "spineHref": "fixture/ch01.xhtml",
      "fragment": null,
      "textHash": "sha256:a2a2",
      "occurrenceIndexAmongSameHash": 0,
      "previousHash": "sha256:a1a1",
      "nextHash": "sha256:a3a3",
      "chapterKey": "ch01",
      "paragraphOrder": 2
    },
    {
      "anchorId": "pa_alpha03",
      "spineHref": "fixture/ch01.xhtml",
      "fragment": null,
      "textHash": "sha256:a3a3",
      "occurrenceIndexAmongSameHash": 0,
      "previousHash": "sha256:a2a2",
      "nextHash": null,
      "chapterKey": "ch01",
      "paragraphOrder": 3
    }
  ]
}
```

- [ ] **Step 4: 创建 fixture-beta 的 Book Package**

结构与 Step 3 完全相同，替换为：`bookKey` 为 `fixture-beta`，`title` 为 `Fixture Beta`，`author` 为 `Fixture Author B`，`sourceFile` 为 `fixtures/ui/minimal/books/fixture-beta.txt`，`sourceSha256` 为 `sha256:bbbb2222`，章节为 `ch01` / `Fixture Beta 第一章`，锚点为 `pa_beta01` / `pa_beta02` / `pa_beta03`，`textHash` 依次为 `sha256:b1b1` / `sha256:b2b2` / `sha256:b3b3`，`spineHref` 为 `fixture/beta-ch01.xhtml`，`previousHash` 与 `nextHash` 按相同规则串接、首尾为 `null`。

`paragraphs.jsonl`:

```text
{"anchorId":"pa_beta01","chapterKey":"ch01","order":1,"text":"占位段落 B1：表面要求背后通常存在未说明的真实关切。"}
{"anchorId":"pa_beta02","chapterKey":"ch01","order":2,"text":"占位段落 B2：识别真实关切后可以重新定义争议本身。"}
{"anchorId":"pa_beta03","chapterKey":"ch01","order":3,"text":"占位段落 B3：重新定义之后需要检查双方是否接受新的问题表述。"}
```

- [ ] **Step 5: 创建两份 book-map.yaml**

`curation/books/fixture-alpha/book-map.yaml`:

```yaml
book: fixture-alpha
focus_summary: 占位示例书 A，用于验证数据合同。

sources:
  deadlock-peripheral-issues:
    chapterHint: Fixture Alpha 第一章
    rangeHint: p001-p002
    quoteHint: 当主要议题无法推进时，先转向外围议题。
  return-to-core-issue:
    chapterHint: Fixture Alpha 第一章
    rangeHint: p003-p003
    quoteHint: 重新开始时应先确认双方仍在同一议题上。

themes:
  - key: deadlock
    title: 僵局处理
    sourceRefs:
      - deadlock-peripheral-issues

items:
  - key: suspend-core-dispute
    type: method
    title: 暂时搁置核心争议
    summary: 主要议题无法推进时，先处理外围议题以恢复进展。
    sourceRefs:
      - deadlock-peripheral-issues
    provenance: author_explicit
    titleSource: curated_label
  - key: confirm-shared-issue
    type: condition
    title: 回到核心议题前先对齐问题
    summary: 恢复讨论时确认双方仍在同一议题上，否则外围共识无法迁移。
    sourceRefs:
      - return-to-core-issue
    provenance: author_implied
    titleSource: curated_label

relations:
  - key: suspend-before-confirm
    from: suspend-core-dispute
    to: confirm-shared-issue
    type: followed_by
    explanation: 先搁置核心争议恢复推进，再回到核心议题前确认问题一致。
    provenance: agent_curated

retiredKeys:
  items: []
  relations: []
  sources: []
```

`curation/books/fixture-beta/book-map.yaml`:

```yaml
book: fixture-beta
focus_summary: 占位示例书 B，用于验证数据合同。

sources:
  position-vs-interest:
    chapterHint: Fixture Beta 第一章
    rangeHint: p001-p002
    quoteHint: 表面要求背后通常存在未说明的真实关切。
  verify-reframing:
    chapterHint: Fixture Beta 第一章
    rangeHint: p003-p003
    quoteHint: 重新定义之后需要检查双方是否接受新的问题表述。

themes: []

items:
  - key: reframe-position-as-interest
    type: principle
    title: 区分表面立场与真实关切
    summary: 从表面要求进入未说明的真实关切，据此重新定义争议。
    sourceRefs:
      - position-vs-interest
    provenance: author_explicit
    titleSource: curated_label
  - key: verify-new-framing
    type: step
    title: 检查新问题表述是否被接受
    summary: 重新定义争议后确认双方接受新的问题表述，否则重构无效。
    sourceRefs:
      - verify-reframing
    provenance: author_explicit
    titleSource: curated_label

relations: []

retiredKeys:
  items: []
  relations: []
  sources: []
```

- [ ] **Step 5.5: 创建合成 `anchors.lock.json`**

P0-A 不实现 anchor resolver（那是 P0-B），但 Compiler 需要一份**准确的** source label →
anchorId 映射。fixture 直接提供合成 lock，Compiler 读取它而不是靠标题匹配猜测。

`curation/books/fixture-alpha/anchors.lock.json`:

```json
{
  "deadlock-peripheral-issues": {
    "resolvedAnchorIds": ["pa_alpha01", "pa_alpha02"],
    "resolvedDisplayRange": "fixture-alpha/ch01/p001-p002",
    "status": "unchanged",
    "sourceSha256": "sha256:aaaa1111",
    "parserFingerprint": "parser_fixture0",
    "anchorResolverFingerprint": "resolver_fixture0"
  },
  "return-to-core-issue": {
    "resolvedAnchorIds": ["pa_alpha03"],
    "resolvedDisplayRange": "fixture-alpha/ch01/p003-p003",
    "status": "unchanged",
    "sourceSha256": "sha256:aaaa1111",
    "parserFingerprint": "parser_fixture0",
    "anchorResolverFingerprint": "resolver_fixture0"
  }
}
```

`curation/books/fixture-beta/anchors.lock.json` 结构相同：`position-vs-interest` →
`["pa_beta01", "pa_beta02"]`，`verify-reframing` → `["pa_beta03"]`，`sourceSha256` 为
`sha256:bbbb2222`。

> 这份 lock 同时给了 Task 8 的 `anchorsLockSchema` 第一个真实消费者——否则那套 Schema
> 在整个 P0-A 里没有任何调用点。

- [ ] **Step 6: 创建 Collection 级策展文件**

`curation/collections/fixture-collection--f00001/collection.yaml`:

```yaml
id: 019c1e7a-4db2-7a68-bc37-12825b7b3c9a
name: Fixture Collection
skill_name: fixture-collection
slug: fixture-collection
contentLocale: zh-CN
bookKeys:
  - fixture-alpha
  - fixture-beta
defaultCanvasPresetKey: full-graph
releasePolicy:
  minNodeCount: 2
  minCrossBookEdgeCount: 1
```

`curation/collections/fixture-collection--f00001/connections.yaml`:

```yaml
connections:
  - key: suspend-supports-reframe
    title: 如何恢复停滞的讨论
    from: fixture-alpha/suspend-core-dispute
    to: fixture-beta/reframe-position-as-interest
    type: complementary_combination
    explanation: >-
      前者让停滞的讨论恢复推进，后者提供推进之后重新定义争议的方法；
      只使用前者会在恢复讨论后再次回到原有争议。
    evidenceSourceRefs:
      - fixture-alpha/deadlock-peripheral-issues
      - fixture-beta/position-vs-interest
```

- [ ] **Step 7: 提交**

```bash
git add fixtures/
git commit -m "test: add minimal synthetic fixture for contract validation"
```

---

## Task 17：Compiler — 三层分区常量与 fixture 加载校验

对应规格 [§8.7 发布输出与本地来源输出](../product/product-spec.md) 与 [§10.1](../product/product-spec.md)。

**Files:**
- Create: `packages/compiler/src/paths.ts`
- Create: `packages/compiler/src/load-fixture.ts`
- Test: `packages/compiler/src/load-fixture.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { loadFixture } from "./load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, LOCAL_SOURCES_DIR } from "./paths.js";

const FIXTURE = "fixtures/ui/minimal";

describe("paths", () => {
  it("keeps local sources outside dist so `deploy dist/` needs no exclusion rules", () => {
    expect(LOCAL_SOURCES_DIR.startsWith("dist")).toBe(false);
    expect(DIST_DATA_DIR).toBe("dist/data");
    expect(DIST_SKILLS_DIR).toBe("dist/skills");
    expect(LOCAL_SOURCES_DIR).toBe("local-sources");
  });
});

describe("loadFixture", () => {
  it("loads two books and one cross-book connection", async () => {
    const loaded = await loadFixture(FIXTURE);
    expect(loaded.dataOrigin).toBe("synthetic_fixture");
    expect(loaded.books.map((book) => book.manifest.bookKey).sort()).toEqual([
      "fixture-alpha",
      "fixture-beta",
    ]);
    expect(loaded.connections.connections).toHaveLength(1);
  });

  it("pairs each book map with its book package", async () => {
    const loaded = await loadFixture(FIXTURE);
    const alpha = loaded.books.find((book) => book.manifest.bookKey === "fixture-alpha");
    expect(alpha?.bookMap.items[0]?.key).toBe("suspend-core-dispute");
    expect(alpha?.paragraphs).toHaveLength(2);
  });

  it("rejects a connection endpoint that is not a known item", async () => {
    await expect(loadFixture(FIXTURE, {
      overrideConnections: {
        connections: [
          {
            key: "dangling",
            title: "悬空",
            from: "fixture-alpha/does-not-exist",
            to: "fixture-beta/reframe-position-as-interest",
            type: "supports",
            explanation: "这条关系引用了不存在的节点，应当被拒绝，用于验证端点校验生效。",
            evidenceSourceRefs: [
              "fixture-alpha/deadlock-peripheral-issues",
              "fixture-beta/position-vs-interest",
            ],
          },
        ],
      },
    })).rejects.toThrow(/不存在的 item key/);
  });

  it("rejects an evidence source ref that is not a declared source label", async () => {
    await expect(loadFixture(FIXTURE, {
      overrideConnections: {
        connections: [
          {
            key: "bad-evidence",
            title: "证据不存在",
            from: "fixture-alpha/suspend-core-dispute",
            to: "fixture-beta/reframe-position-as-interest",
            type: "supports",
            explanation: "这条关系引用了不存在的 source label，应当被拒绝，用于验证来源校验生效。",
            evidenceSourceRefs: ["fixture-alpha/nope", "fixture-beta/position-vs-interest"],
          },
        ],
      },
    })).rejects.toThrow(/不存在的 source label/);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/load-fixture.test.ts`
Expected: FAIL，无法解析 `./load-fixture.js`。

- [ ] **Step 3: 实现 `paths.ts`**

```ts
/**
 * 三层运行时分区。见规格 §8.7、§10.1。
 * dist/ 是唯一可发布目录，整目录部署安全；local-sources/ 与 dist/ 平级，绝不进入发布包。
 */
export const DIST_DIR = "dist";
export const DIST_DATA_DIR = "dist/data";
export const DIST_SKILLS_DIR = "dist/skills";
export const LOCAL_SOURCES_DIR = "local-sources";

export const COMPILED_BOOKS_DIR = "compiled/books";
export const CURATION_BOOKS_DIR = "curation/books";
export const CURATION_COLLECTIONS_DIR = "curation/collections";
```

- [ ] **Step 4: 实现 `load-fixture.ts`**

```ts
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  anchorsFileSchema,
  anchorsLockSchema,
  bookManifestSchema,
  bookMapSchema,
  chaptersFileSchema,
  collectionCurationSchema,
  connectionsSchema,
  paragraphRecordSchema,
  type AnchorsFile,
  type AnchorsLock,
  type BookManifest,
  type BookMap,
  type ChaptersFile,
  type CollectionCuration,
  type ParagraphRecord,
} from "@bkg/schema";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "./paths.js";

export type LoadedBook = {
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly bookMap: BookMap;
  readonly anchorsLock: AnchorsLock;
};

export type LoadedFixture = {
  readonly dataOrigin: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: ReturnType<typeof connectionsSchema.parse>;
};

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readYaml(path: string): Promise<unknown> {
  return parseYaml(await readFile(path, "utf8"));
}

export type LoadOptions = { readonly overrideConnections?: unknown };

export async function loadFixture(root: string, options: LoadOptions = {}): Promise<LoadedFixture> {
  const marker = (await readJson(join(root, "fixture.json"))) as {
    dataOrigin: string;
    routeKey: string;
  };

  const bookDirs = await readdir(join(root, COMPILED_BOOKS_DIR));
  const books: LoadedBook[] = [];
  for (const bookKey of bookDirs.sort()) {
    const packageDir = join(root, COMPILED_BOOKS_DIR, bookKey);
    const paragraphsRaw = await readFile(join(packageDir, "paragraphs.jsonl"), "utf8");
    const paragraphs = paragraphsRaw
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => paragraphRecordSchema.parse(JSON.parse(line)));

    books.push({
      manifest: bookManifestSchema.parse(await readJson(join(packageDir, "manifest.json"))),
      chapters: chaptersFileSchema.parse(await readJson(join(packageDir, "chapters.json"))),
      anchors: anchorsFileSchema.parse(await readJson(join(packageDir, "anchors.json"))),
      paragraphs,
      bookMap: bookMapSchema.parse(
        await readYaml(join(root, CURATION_BOOKS_DIR, bookKey, "book-map.yaml")),
      ),
      anchorsLock: anchorsLockSchema.parse(
        await readJson(join(root, CURATION_BOOKS_DIR, bookKey, "anchors.lock.json")),
      ),
    });
  }

  for (const book of books) assertLockCoversSources(book);

  const collectionDir = join(root, CURATION_COLLECTIONS_DIR, marker.routeKey);
  const collection = collectionCurationSchema.parse(
    await readYaml(join(collectionDir, "collection.yaml")),
  );
  const connections = connectionsSchema.parse(
    options.overrideConnections ?? (await readYaml(join(collectionDir, "connections.yaml"))),
  );

  assertConnectionsResolve(books, connections.connections);

  return {
    dataOrigin: marker.dataOrigin,
    routeKey: marker.routeKey,
    collection,
    books,
    connections,
  };
}

/** 每个 source label 都必须在 lock 中解析到当前书籍存在的 anchorId。 */
function assertLockCoversSources(book: LoadedBook): void {
  const knownAnchors = new Set(book.anchors.anchors.map((anchor) => anchor.anchorId));
  for (const label of Object.keys(book.bookMap.sources)) {
    const entry = book.anchorsLock[label];
    if (!entry) {
      throw new Error(`${book.manifest.bookKey}：source label ${label} 在 anchors.lock.json 中缺失`);
    }
    for (const anchorId of entry.resolvedAnchorIds) {
      if (!knownAnchors.has(anchorId)) {
        throw new Error(
          `${book.manifest.bookKey}：source label ${label} 解析到不存在的 anchorId ${anchorId}`,
        );
      }
    }
  }
}

function assertConnectionsResolve(
  books: readonly LoadedBook[],
  connections: ReturnType<typeof connectionsSchema.parse>["connections"],
): void {
  const itemKeys = new Set<string>();
  const sourceLabels = new Set<string>();
  for (const book of books) {
    for (const item of book.bookMap.items) itemKeys.add(`${book.manifest.bookKey}/${item.key}`);
    for (const label of Object.keys(book.bookMap.sources)) {
      sourceLabels.add(`${book.manifest.bookKey}/${label}`);
    }
  }

  for (const connection of connections) {
    for (const endpoint of [connection.from, connection.to]) {
      if (!itemKeys.has(endpoint)) {
        throw new Error(`连接 ${connection.key} 引用了不存在的 item key：${endpoint}`);
      }
    }
    for (const ref of connection.evidenceSourceRefs) {
      if (!sourceLabels.has(ref)) {
        throw new Error(`连接 ${connection.key} 引用了不存在的 source label：${ref}`);
      }
    }
  }
}
```

- [ ] **Step 5: 运行确认通过**

Run: `npx vitest run packages/compiler/src/load-fixture.test.ts`
Expected: PASS，5 tests。

- [ ] **Step 6: 提交**

```bash
git add packages/compiler/src/paths.ts packages/compiler/src/load-fixture.ts packages/compiler/src/load-fixture.test.ts
git commit -m "feat(compiler): add partition constants and fixture loading with reference checks"
```

---

## Task 18：Compiler — dist/data 输出

对应规格 [§8.7](../product/product-spec.md)：`dist/data` 只含知识数据与限长 quote。

**Files:**
- Create: `packages/compiler/src/emit-dist-data.ts`
- Test: `packages/compiler/src/emit-dist-data.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  collectionSchema,
  countGraphemes,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
} from "@bkg/schema";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

describe("buildDistData", () => {
  it("satisfies its own runtime schema", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(() => collectionSchema.parse(data.collection)).not.toThrow();
    for (const node of data.nodes) expect(() => knowledgeNodeSchema.parse(node)).not.toThrow();
    for (const edge of data.edges) expect(() => knowledgeEdgeSchema.parse(edge)).not.toThrow();
    for (const span of data.sources) expect(() => sourceSpanSchema.parse(span)).not.toThrow();
    expect(() => portableExcerptRegistrySchema.parse(data.excerptRegistry)).not.toThrow();
  });

  it("gives each source label its own anchor range", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    const alpha = data.sources.filter((span) => span.bookKey === "fixture-alpha");
    expect(alpha).toHaveLength(2);
    expect(alpha[0]?.anchorIds).not.toEqual(alpha[1]?.anchorIds);
    expect(alpha.map((span) => span.quote)).not.toEqual([alpha[0]?.quote, alpha[0]?.quote]);
  });

  it("derives node and edge ids from semantic keys only", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(data.nodes).toHaveLength(4);
    for (const node of data.nodes) {
      expect(node.id).toMatch(/^n_[0-9a-f]{6}$/);
    }
    expect(data.edges).toHaveLength(1);
    expect(data.edges[0]?.id).toMatch(/^e_[0-9a-f]{6}$/);
    expect(data.edges[0]?.crossBook).toBe(true);
    expect(data.edges[0]?.provenance).toBe("agent_curated");
  });

  it("is deterministic across runs", async () => {
    const first = buildDistData(await loadFixture(FIXTURE));
    const second = buildDistData(await loadFixture(FIXTURE));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("truncates every canonical portable quote to the SourceSpan budget", async () => {
    const data = buildDistData(await loadFixture(FIXTURE), {
      portableExcerptPolicy: {
        sourceSpanQuoteMaxGraphemes: 8,
        skillQuoteMaxGraphemesPerSource: 8,
      },
    });
    for (const span of data.sources) {
      expect(countGraphemes(span.quote)).toBeLessThanOrEqual(8);
    }
  });

  it("counts one canonical quote once across UI and Skill usages", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    const entry = data.excerptRegistry.books.flatMap((book) => book.entries)[0]!;
    expect(entry.usedBy).toEqual([
      "dist/data/collections/fixture-collection--f00001/sources.json",
      "dist/skills/fixture-collection--f00001/references/index.json",
    ]);
    expect(entry.graphemeCount).toBe(countGraphemes(entry.quote));
  });

  it("never emits a context field on source spans", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    for (const span of data.sources) {
      expect(span).not.toHaveProperty("context");
      expect(span.anchorIds.length).toBeGreaterThan(0);
    }
  });

  it("emits no machine-local source or build paths into dist/data", async () => {
    const portable = JSON.stringify(buildDistData(await loadFixture(FIXTURE)));
    expect(portable).not.toMatch(/data\/books\//);
    expect(portable).not.toMatch(/compiled\//);
    expect(portable).not.toMatch(/local-sources\//);
    expect(portable).not.toMatch(/\/Users\//);
  });

  it("assigns stable display index and color token per book", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(data.books.map((book) => book.colorToken)).toEqual(["book-1", "book-2"]);
    expect(data.books.map((book) => book.displayIndex)).toEqual([1, 2]);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/emit-dist-data.test.ts`
Expected: FAIL，无法解析 `./emit-dist-data.js`。

- [ ] **Step 3: 实现 `emit-dist-data.ts`**

```ts
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  truncateToGraphemeBudget,
  type Book,
  type Collection,
  type KnowledgeEdge,
  type KnowledgeNode,
  type PortableExcerptPolicy,
  type PortableExcerptRegistry,
  type SourceSpan,
  portableExcerptPolicySchema,
} from "@bkg/schema";
import { hashCanonical } from "./fingerprint.js";
import { assertNoIdCollisions, deriveEdgeId, deriveNodeId } from "./ids.js";
import type { LoadedBook, LoadedFixture } from "./load-fixture.js";

const COLOR_TOKENS = ["book-1", "book-2", "book-3", "book-4", "book-5", "book-6"] as const;

export type DistData = {
  readonly collection: Collection;
  readonly books: readonly Book[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly excerptRegistry: PortableExcerptRegistry;
};

export type BuildOptions = {
  readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy>;
  readonly localSourceFingerprints?: Readonly<Record<string, string>>;
};

/**
 * 定位一律走 `anchors.lock.json` 的 resolvedAnchorIds，不做标题匹配、不读 rangeHint、
 * 不用段落序号兜底。P0-A 的 lock 由 fixture 直接提供；P0-B 起由 anchor resolver 生成并
 * 支持 unchanged/moved/changed/ambiguous/missing 迁移。消费端代码不变。
 */
function buildSourceSpans(book: LoadedBook, quoteBudget: number): SourceSpan[] {
  const paragraphByAnchor = new Map(book.paragraphs.map((p) => [p.anchorId, p]));
  const chapterByAnchor = new Map<string, { chapterKey: string; title: string }>();
  for (const chapter of book.chapters.chapters) {
    for (const anchorId of chapter.anchorIds) {
      chapterByAnchor.set(anchorId, { chapterKey: chapter.chapterKey, title: chapter.title });
    }
  }

  return Object.entries(book.bookMap.sources)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([label]) => {
      const anchorIds = book.anchorsLock[label]!.resolvedAnchorIds;
      const chapters = new Set(anchorIds.map((id) => chapterByAnchor.get(id)?.chapterKey));
      if (chapters.size !== 1) {
        throw new Error(`source label ${label} 的锚点跨越多个章节，V1 不支持跨章来源范围`);
      }
      const chapter = chapterByAnchor.get(anchorIds[0]!)!;
      const paragraphs = anchorIds.map((anchorId) => paragraphByAnchor.get(anchorId)!);
      const orders = paragraphs.map((paragraph) => paragraph.order);

      return {
        key: `${book.manifest.bookKey}/${label}`,
        bookKey: book.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        anchorIds: [...anchorIds],
        quote: truncateToGraphemeBudget(paragraphs.map((p) => p.text).join("\n\n"), quoteBudget),
        display: {
          chapterLabel: chapter.title,
          paragraphStart: Math.min(...orders),
          paragraphEnd: Math.max(...orders),
        },
      } satisfies SourceSpan;
    });
}

export function buildDistData(fixture: LoadedFixture, options: BuildOptions = {}): DistData {
  const policy = portableExcerptPolicySchema.parse({
    ...DEFAULT_PORTABLE_EXCERPT_POLICY,
    ...options.portableExcerptPolicy,
  });
  const quoteBudget = policy.sourceSpanQuoteMaxGraphemes;

  const books: Book[] = fixture.books.map((book, index) => {
    const colorToken = COLOR_TOKENS[index];
    if (!colorToken) throw new Error("V1 画布同时最多显示 6 本书");
    return {
      key: book.manifest.bookKey,
      displayIndex: index + 1,
      title: book.manifest.title,
      author: book.manifest.author,
      language: book.manifest.language,
      focusSummary: book.bookMap.focus_summary,
      colorToken,
      localSourceFingerprint:
        options.localSourceFingerprints?.[book.manifest.bookKey] ?? "lsrc_000000000000",
    };
  });

  const nodes: KnowledgeNode[] = [];
  const sources: SourceSpan[] = [];
  for (const book of fixture.books) {
    sources.push(...buildSourceSpans(book, quoteBudget));
    for (const item of book.bookMap.items) {
      nodes.push({
        id: deriveNodeId(book.manifest.bookKey, item.key),
        type: item.type,
        title: item.title,
        summary: item.summary,
        bookKey: book.manifest.bookKey,
        sourceKeys: item.sourceRefs.map((ref) => `${book.manifest.bookKey}/${ref}`),
        provenance: item.provenance,
        titleSource: item.titleSource,
      });
    }
  }

  const nodeIdByRef = new Map<string, string>();
  for (const book of fixture.books) {
    for (const item of book.bookMap.items) {
      nodeIdByRef.set(
        `${book.manifest.bookKey}/${item.key}`,
        deriveNodeId(book.manifest.bookKey, item.key),
      );
    }
  }

  const edges: KnowledgeEdge[] = fixture.connections.connections.map((connection) => ({
    id: deriveEdgeId(fixture.collection.id, connection.key),
    from: nodeIdByRef.get(connection.from)!,
    to: nodeIdByRef.get(connection.to)!,
    type: connection.type,
    explanation: connection.explanation,
    evidenceSourceKeys: [...connection.evidenceSourceRefs],
    provenance: "agent_curated",
    crossBook: true,
  }));

  assertNoIdCollisions([
    ...nodes.map((node) => ({ id: node.id, source: `node ${node.title}` })),
    ...edges.map((edge) => ({ id: edge.id, source: `edge ${edge.id}` })),
  ]);

  const publicationFingerprint = hashCanonical({
    compilerContract: "p0-a",
    portableExcerptPolicy: policy,
    graphemeAlgorithm: "intl-segmenter-v1",
    nodeVersion: process.versions.node,
    icuVersion: process.versions.icu ?? "unknown",
    dedupeAlgorithm: "book-anchor-text-v1",
  });
  type RegistryEntry = PortableExcerptRegistry["books"][number]["entries"][number];
  const entriesByBook = new Map<string, Map<string, RegistryEntry>>();
  for (const span of sources) {
    const normalizedTextHash = hashCanonical(span.quote.normalize("NFC"));
    const identity = `${span.anchorIds.join(",")}\0${normalizedTextHash}`;
    const excerptKey = `ex_${hashCanonical({
      bookKey: span.bookKey,
      anchorIds: span.anchorIds,
      normalizedTextHash,
    }).slice("sha256:".length, "sha256:".length + 12)}`;
    const entries = entriesByBook.get(span.bookKey) ?? new Map<string, RegistryEntry>();
    const existing = entries.get(identity);
    if (existing) {
      existing.sourceKeys.push(span.key);
      existing.sourceKeys.sort();
      continue;
    }
    entries.set(identity, {
      excerptKey,
      sourceKeys: [span.key],
      bookKey: span.bookKey,
      anchorIds: [...span.anchorIds],
      normalizedTextHash,
      quote: span.quote,
      graphemeCount: countGraphemes(span.quote),
      usedBy: [
        `dist/data/collections/${fixture.routeKey}/sources.json`,
        `dist/skills/${fixture.routeKey}/references/index.json`,
      ],
    });
    entriesByBook.set(span.bookKey, entries);
  }

  const excerptRegistry: PortableExcerptRegistry = {
    schemaVersion: 1,
    publicationFingerprint,
    books: fixture.books.map((book) => {
    const normalizedBodyGraphemeCount = countGraphemes(
        book.paragraphs.map((paragraph) => paragraph.text).join("\n\n"),
      );
      const entries = [...(entriesByBook.get(book.manifest.bookKey)?.values() ?? [])].sort(
        (left, right) =>
          left.excerptKey < right.excerptKey ? -1 : left.excerptKey > right.excerptKey ? 1 : 0,
      );
      const maxPortableGraphemes = Math.min(
        Math.floor(normalizedBodyGraphemeCount * policy.portableQuoteMaxRatioPerBook),
        policy.portableQuoteMaxGraphemesPerBook,
      );
      return {
        bookKey: book.manifest.bookKey,
        normalizedBodyGraphemeCount,
        maxPortableGraphemes,
        totalUniqueGraphemes: entries.reduce((total, entry) => total + entry.graphemeCount, 0),
        entries,
      };
    }),
  };

  return {
    collection: {
      id: fixture.collection.id,
      name: fixture.collection.name,
      slug: fixture.collection.slug,
      routeKey: fixture.routeKey,
      contentLocale: fixture.collection.contentLocale,
      skillName: fixture.collection.skill_name,
      skillBrowsePath: `dist/skills/${fixture.routeKey}`,
      bookKeys: [...fixture.collection.bookKeys],
      defaultCanvasPresetKey: fixture.collection.defaultCanvasPresetKey,
      sourceMaintenanceStatus: null,
      schemaVersion: 1,
    },
    books,
    nodes,
    edges,
    sources,
    excerptRegistry,
  };
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/compiler/src/emit-dist-data.test.ts`
Expected: PASS，9 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts
git commit -m "feat(compiler): build dist data projection from fixture"
```

---

## Task 19：Compiler — local-sources 按章分片与指纹配对

对应规格 [§8.7 逐书版本配对](../product/product-spec.md)：章节切片、逐书指纹、索引不写编译期可用布尔值。

**Files:**
- Create: `packages/compiler/src/emit-local-sources.ts`
- Test: `packages/compiler/src/emit-local-sources.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildLocalSources } from "./emit-local-sources.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

describe("buildLocalSources", () => {
  it("emits one shard per chapter with full paragraph text", async () => {
    const local = buildLocalSources(await loadFixture(FIXTURE));
    const alpha = local.books.find((book) => book.index.bookKey === "fixture-alpha")!;
    expect(alpha.chapters).toHaveLength(1);
    expect(alpha.chapters[0]?.shard.paragraphs).toHaveLength(2);
    expect(alpha.chapters[0]?.shard.paragraphs[0]?.text).toContain("占位段落 A1");
  });

  it("pairs the index fingerprint with the per-book fingerprint", async () => {
    const local = buildLocalSources(await loadFixture(FIXTURE));
    for (const book of local.books) {
      expect(book.index.localSourceFingerprint).toBe(book.fingerprint);
      expect(book.fingerprint).toMatch(/^lsrc_[0-9a-f]{12}$/);
    }
  });

  it("never writes a compile-time availability flag", async () => {
    const local = buildLocalSources(await loadFixture(FIXTURE));
    for (const book of local.books) {
      expect(book.index).not.toHaveProperty("available");
    }
    expect(local.rootIndex).not.toHaveProperty("available");
  });

  it("is deterministic across runs", async () => {
    const first = buildLocalSources(await loadFixture(FIXTURE));
    const second = buildLocalSources(await loadFixture(FIXTURE));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("lists chapter paths that match the schema-required shape", async () => {
    const local = buildLocalSources(await loadFixture(FIXTURE));
    for (const book of local.books) {
      for (const entry of book.index.chapters) {
        expect(entry.path).toMatch(/^chapters\/[a-z0-9-]+\.json$/);
      }
    }
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/emit-local-sources.test.ts`
Expected: FAIL，无法解析 `./emit-local-sources.js`。

- [ ] **Step 3: 实现 `emit-local-sources.ts`**

```ts
import type { LocalSourceBookIndex, LocalSourceChapter } from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import { computeLocalSourceFingerprint, computeShardsManifestHash, hashCanonical } from "./fingerprint.js";
import type { LoadedBook, LoadedFixture } from "./load-fixture.js";

export type ChapterOutput = {
  readonly path: string;
  readonly shard: LocalSourceChapter;
  readonly contents: string;
};

export type LocalSourceBook = {
  readonly bookKey: string;
  readonly fingerprint: string;
  readonly index: LocalSourceBookIndex;
  readonly chapters: readonly ChapterOutput[];
};

export type LocalSources = {
  readonly rootIndex: { readonly books: ReadonlyArray<{ bookKey: string; path: string }> };
  readonly books: readonly LocalSourceBook[];
};

function buildBook(book: LoadedBook): LocalSourceBook {
  const paragraphByAnchor = new Map(book.paragraphs.map((p) => [p.anchorId, p]));

  const chapters: ChapterOutput[] = book.chapters.chapters
    .slice()
    .sort((left, right) => left.order - right.order)
    .map((chapter) => {
      const shard: LocalSourceChapter = {
        bookKey: book.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        title: chapter.title,
        paragraphs: chapter.anchorIds.map((anchorId) => {
          const paragraph = paragraphByAnchor.get(anchorId);
          if (!paragraph) throw new Error(`章节 ${chapter.chapterKey} 引用了缺失的段落 ${anchorId}`);
          return { anchorId, order: paragraph.order, text: paragraph.text };
        }),
      };
      return {
        path: `chapters/${chapter.chapterKey}.json`,
        shard,
        contents: canonicalJsonFile(shard),
      };
    });

  const shardEntries = chapters.map((chapter) => ({
    path: chapter.path,
    sha256: hashCanonical(chapter.shard),
  }));

  const fingerprint = computeLocalSourceFingerprint({
    sourceSha256: book.manifest.sourceSha256,
    parserFingerprint: book.manifest.parserFingerprint,
    bookPackageSchemaVersion: book.manifest.bookPackageSchemaVersion,
    chaptersHash: hashCanonical(book.chapters),
    shardsManifestHash: computeShardsManifestHash(shardEntries),
  });

  return {
    bookKey: book.manifest.bookKey,
    fingerprint,
    index: {
      bookKey: book.manifest.bookKey,
      localSourceFingerprint: fingerprint,
      chapters: chapters.map((chapter, position) => ({
        chapterKey: chapter.shard.chapterKey,
        title: chapter.shard.title,
        path: chapter.path,
        sha256: shardEntries[position]!.sha256,
      })),
    },
    chapters,
  };
}

export function buildLocalSources(fixture: LoadedFixture): LocalSources {
  const books = fixture.books.map(buildBook);
  return {
    rootIndex: {
      books: books.map((book) => ({
        bookKey: book.bookKey,
        path: `books/${book.bookKey}/index.json`,
      })),
    },
    books,
  };
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run packages/compiler/src/emit-local-sources.test.ts`
Expected: PASS，5 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src/emit-local-sources.ts packages/compiler/src/emit-local-sources.test.ts
git commit -m "feat(compiler): build chapter-sharded local sources with fingerprint pairing"
```

---

## Task 20：Compiler — dist/skills 桩

对应规格 [§8.7](../product/product-spec.md) 与版权边界：`references/` 是锚点索引与限长引文，**不含整章原文**。

**Files:**
- Create: `packages/schema/src/skill-reference.ts`
- Test: `packages/schema/src/skill-reference.test.ts`
- Create: `packages/compiler/src/emit-dist-skills.ts`
- Test: `packages/compiler/src/emit-dist-skills.test.ts`

- [ ] **Step 1: 定义并测试可携带 Skill 引用合同**

`packages/schema/src/skill-reference.ts`：

```ts
import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { collectionIdSchema } from "./runtime.js";
import { anchorIdSchema } from "./source.js";

export const skillReferenceEntrySchema = z
  .object({
    sourceKey: z.string().min(1),
    bookKey: z.string().min(1),
    bookTitle: z.string().min(1),
    chapterKey: z.string().min(1),
    anchorIds: z.array(anchorIdSchema).min(1),
    quote: z
      .string()
      .min(1)
      .refine(
        (quote) =>
          countGraphemes(quote) <=
          DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource,
        "Skill 引文超过 portable excerpt budget",
      ),
    localSourceFingerprint: z.string().min(1).nullable(),
  })
  .strict();

export const skillReferenceIndexSchema = z
  .object({
    schemaVersion: z.literal(1),
    collectionId: collectionIdSchema,
    references: z.record(z.string().min(1), skillReferenceEntrySchema),
  })
  .strict()
  .superRefine((index, ctx) => {
    for (const [key, entry] of Object.entries(index.references)) {
      if (key !== entry.sourceKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "references 的 map key 必须与 entry.sourceKey 相同",
          path: ["references", key, "sourceKey"],
        });
      }
    }
  });

export type SkillReferenceIndex = z.infer<typeof skillReferenceIndexSchema>;
```

`skill-reference.test.ts` 至少覆盖：

- 接受只含逻辑引用、锚点、指纹和 150-grapheme 以内 canonical quote 的索引；
- `.strict()` 拒绝 entry 中的 `localPath`；
- map key 与 `sourceKey` 不一致时失败；
- 151-grapheme 引文失败。

在 `packages/schema/src/index.ts` 导出 `./skill-reference.js`。

Run: `npx vitest run packages/schema/src/skill-reference.test.ts`  
Expected: PASS，4 tests。

- [ ] **Step 2: 写失败的 Compiler 测试**

```ts
import { countGraphemes, skillReferenceIndexSchema } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { buildSkillFiles } from "./emit-dist-skills.js";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

async function build() {
  const fixture = await loadFixture(FIXTURE);
  return buildSkillFiles(fixture, buildDistData(fixture));
}

describe("buildSkillFiles", () => {
  it("emits SKILL.md with the required frontmatter", async () => {
    const files = await build();
    const skill = files.find((file) => file.path === "SKILL.md")!;
    expect(skill.contents).toMatch(/^---\nname: fixture-collection\n/);
    expect(skill.contents).toContain("## Source and Synthesis Policy");
  });

  it("documents the path-free resolver contract with collection scope", async () => {
    const files = await build();
    const skill = files.find((file) => file.path === "SKILL.md")!;
    expect(skill.contents).toContain(
      "resolve --collection 019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    );
    expect(skill.contents).toContain("--source <bookKey/sourceLabel> --context span");
  });

  it("emits references as an anchor index, never chapter text", async () => {
    const files = await build();
    const paths = files.map((file) => file.path);
    expect(paths).toContain("references/index.json");
    expect(paths.some((path) => /^references\/books\/.+\.md$/.test(path))).toBe(false);
  });

  it("keeps every reference quote inside the skill excerpt budget", async () => {
    const files = await build();
    const index = JSON.parse(files.find((file) => file.path === "references/index.json")!.contents);
    expect(() => skillReferenceIndexSchema.parse(index)).not.toThrow();
    for (const entry of Object.values(index.references) as Array<{ quote: string }>) {
      expect(countGraphemes(entry.quote)).toBeLessThanOrEqual(150);
    }
  });

  it("reuses the exact canonical portable quote from dist/data", async () => {
    const fixture = await loadFixture(FIXTURE);
    const data = buildDistData(fixture);
    const files = buildSkillFiles(fixture, data);
    const index = JSON.parse(files.find((file) => file.path === "references/index.json")!.contents);
    for (const span of data.sources) {
      expect(index.references[span.key].quote).toBe(span.quote);
    }
  });

  it("writes no machine-local paths into the portable skill", async () => {
    const files = await build();
    for (const file of files) {
      expect(file.contents).not.toMatch(/local-sources\//);
      expect(file.contents).not.toMatch(/compiled\//);
      expect(file.contents).not.toMatch(/\/Users\//);
      expect(file.contents).not.toContain("localPath");
    }
  });

  it("is deterministic and canonically serialized", async () => {
    const first = await build();
    const second = await build();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run packages/compiler/src/emit-dist-skills.test.ts`
Expected: FAIL，无法解析 `./emit-dist-skills.js`。

- [ ] **Step 4: 实现 `emit-dist-skills.ts`**

```ts
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  skillReferenceIndexSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import type { DistData } from "./emit-dist-data.js";
import type { LoadedFixture } from "./load-fixture.js";

export type SkillFile = { readonly path: string; readonly contents: string };

/**
 * P0-A 骨架：只产出固定结构与 references 锚点索引，不做语义生成。
 * 真实 Skill 内容生成属于 P0-D3。
 */
export function buildSkillFiles(fixture: LoadedFixture, data: DistData): SkillFile[] {
  const bookTitles = new Map(data.books.map((book) => [book.key, book.title]));

  const fingerprints = new Map(data.books.map((book) => [book.key, book.localSourceFingerprint]));

  // 只写逻辑引用：sourceKey + anchorIds + 指纹。
  // 禁止写 localPath 或任何本机路径——Skill 是可携带产物，路径既泄露文件结构又在
  // Skill 被复制后失效。见 copyright-and-source-boundaries.md §4.2。
  const references: Record<string, unknown> = {};
  for (const span of data.sources) {
    if (
      countGraphemes(span.quote) >
      DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource
    ) {
      throw new Error(`Skill 引文超过预算：${span.key}`);
    }
    references[span.key] = {
      sourceKey: span.key,
      bookKey: span.bookKey,
      bookTitle: bookTitles.get(span.bookKey) ?? span.bookKey,
      chapterKey: span.chapterKey,
      anchorIds: span.anchorIds,
      // UI 与 Skill 必须复用同一份 canonical portable quote，不在 Skill 出口二次截断。
      quote: span.quote,
      localSourceFingerprint: fingerprints.get(span.bookKey) ?? null,
    };
  }

  const referenceIndex = skillReferenceIndexSchema.parse({
    schemaVersion: 1,
    collectionId: fixture.collection.id,
    references,
  });

  const skillMd = [
    "---",
    `name: ${fixture.collection.skill_name}`,
    `description: "Cross-book knowledge compiled from ${data.books.length} sources."`,
    "---",
    "",
    `# ${fixture.collection.name}`,
    "",
    "## How to Use This Skill",
    "",
    "## Source Corpus",
    "",
    ...data.books.map((book, index) => `${index + 1}. ${book.title}`),
    "",
    "## Core Synthesis",
    "",
    "## Task Router",
    "",
    "## Module Index",
    "",
    "## Book Perspective Index",
    "",
    "## Supporting Files",
    "",
    "## Source and Synthesis Policy",
    "",
    "references/ 只保存来源锚点与限长引文，不含整章原文。",
    "需要完整上下文时执行：",
    "",
    "```bash",
    `books-to-knowledge-graph resolve --collection ${fixture.collection.id} \\`,
    "  --source <bookKey/sourceLabel> --context span",
    "```",
    "",
    "该命令在能够发现生成本 Skill 的项目时可用。命令不可用、项目不可发现或来源指纹不匹配时，",
    "只能使用下面的限长引文，并明确说明来源无法展开——不得按章节或段落序号猜测。",
    "",
  ].join("\n");

  const readme = [
    "# references",
    "",
    "本目录是**锚点索引**，不是原文副本，也不含任何本机文件路径。",
    "每条记录含 sourceKey、anchorIds、限长引文和 localSourceFingerprint。",
    `完整上下文通过 \`books-to-knowledge-graph resolve --collection ${fixture.collection.id}`,
    "--source <bookKey/sourceLabel> --context span` 获取。",
    "见规格 §8.7 与版权边界文档 §4.2。",
    "",
  ].join("\n");

  return [
    { path: "SKILL.md", contents: skillMd },
    { path: "references/index.json", contents: canonicalJsonFile(referenceIndex) },
    { path: "references/README.md", contents: readme },
  ];
}
```

- [ ] **Step 5: 运行确认通过**

Run: `npx vitest run packages/compiler/src/emit-dist-skills.test.ts`
Expected: PASS，7 tests。

- [ ] **Step 6: 提交**

```bash
git add packages/schema/src/skill-reference.ts packages/schema/src/skill-reference.test.ts \
  packages/schema/src/index.ts packages/compiler/src/emit-dist-skills.ts \
  packages/compiler/src/emit-dist-skills.test.ts
git commit -m "feat(compiler): emit skill skeleton with anchor-index references"
```

---

## Task 21：Compiler CLI 与端到端验收

对应规格 [§13 P0-A 验收](../product/product-spec.md) 与 [§7.5](../product/product-spec.md)：正式构建必须拒绝 synthetic fixture。

**Files:**
- Create: `packages/compiler/src/write-outputs.ts`
- Create: `packages/compiler/src/cli.ts`
- Test: `packages/compiler/src/cli.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compile } from "./cli.js";

const FIXTURE = "fixtures/ui/minimal";
let outDir = "";

afterEach(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
  outDir = "";
});

async function compileToTemp(options: Parameters<typeof compile>[0] = {}) {
  outDir = await mkdtemp(join(tmpdir(), "bkg-"));
  await compile({ fixtureRoot: FIXTURE, outRoot: outDir, ...options });
  return outDir;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** 完整文件清单 + 逐文件内容 hash，用于比较两次构建是否逐字节一致。 */
async function snapshotTree(root: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        const contents = await readFile(full);
        snapshot[relative(root, full)] = createHash("sha256").update(contents).digest("hex");
      }
    }
  };
  await walk(root);
  return snapshot;
}

describe("compile", () => {
  it("writes all three partitions", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, "dist/data/index.json"))).toBe(true);
    expect(await exists(join(out, "dist/data/collections/fixture-collection--f00001/nodes.json"))).toBe(true);
    expect(await exists(join(out, "dist/data/collections/fixture-collection--f00001/excerpt-registry.json"))).toBe(true);
    expect(await exists(join(out, "dist/skills/fixture-collection--f00001/SKILL.md"))).toBe(true);
    expect(await exists(join(out, "local-sources/books/fixture-alpha/chapters/ch01.json"))).toBe(true);
  });

  it("keeps local-sources outside dist", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, "dist/local-sources"))).toBe(false);
    expect(await exists(join(out, "local-sources"))).toBe(true);
  });

  it("pairs fingerprints across the publishable and local tiers", async () => {
    const out = await compileToTemp();
    const published = JSON.parse(await readFile(join(out, "dist/data/books/fixture-alpha.json"), "utf8"));
    const local = JSON.parse(await readFile(join(out, "local-sources/books/fixture-alpha/index.json"), "utf8"));
    expect(published.localSourceFingerprint).toBe(local.localSourceFingerprint);
  });

  it("produces a byte-identical tree on a second run", async () => {
    const first = await compileToTemp();
    const treeA = await snapshotTree(first);
    await rm(first, { recursive: true, force: true });
    const second = await compileToTemp();
    const treeB = await snapshotTree(second);
    // 比较完整文件清单与逐文件内容 hash，而不是只比一个文件
    expect(treeB).toEqual(treeA);
  });

  it("replaces the whole tree so stale artifacts cannot survive", async () => {
    const out = await compileToTemp();
    const stale = join(out, "dist/data/collections/fixture-collection--f00001/stale.json");
    await writeFile(stale, "{}", "utf8");
    expect(await exists(stale)).toBe(true);

    await compile({ fixtureRoot: FIXTURE, outRoot: out });
    expect(await exists(stale)).toBe(false);
    expect(await exists(join(out, "dist/data/index.json"))).toBe(true);
  });

  it("leaves no staging directory behind", async () => {
    const out = await compileToTemp();
    expect(await exists(join(out, ".bkg-staging"))).toBe(false);
  });

  it("keeps full chapter text out of dist", async () => {
    const out = await compileToTemp();
    const sources = await readFile(
      join(out, "dist/data/collections/fixture-collection--f00001/sources.json"),
      "utf8",
    );
    expect(sources).not.toContain("占位段落 A2：外围议题达成一致后");
  });

  it("refuses a synthetic fixture when building for release", async () => {
    await expect(compileToTemp({ release: true })).rejects.toThrow(/synthetic_fixture/);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run packages/compiler/src/cli.test.ts`
Expected: FAIL，无法解析 `./cli.js`。

- [ ] **Step 3: 实现 `write-outputs.ts`**

```ts
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type OutputFile = { readonly path: string; readonly contents: string };

/** 顶层产物目录。整棵树替换，避免上次构建的文件残留成为幽灵产物。 */
const MANAGED_ROOTS = ["dist", "local-sources"] as const;

/**
 * 写入 staging 目录后整棵替换，而不是就地覆盖：
 * - 就地覆盖只会写新文件，删掉的产物会残留，导致"确定性"实际不成立；
 * - staging 保证构建数据全部准备完成后才开始替换托管目录。
 * P0-A 只保证无陈旧文件和正常完成时的整树替换，不宣称两个顶层目录具备跨进程崩溃原子性；
 * 带备份、回滚和发布指针切换的最终原子发布由 P0-D3 实现。
 */
export async function writeAll(outRoot: string, files: readonly OutputFile[]): Promise<void> {
  const staging = join(outRoot, ".bkg-staging");
  await rm(staging, { recursive: true, force: true });

  for (const file of files) {
    const target = join(staging, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.contents, "utf8");
  }

  for (const root of MANAGED_ROOTS) {
    const staged = join(staging, root);
    const published = join(outRoot, root);
    await rm(published, { recursive: true, force: true });
    await mkdir(dirname(published), { recursive: true });
    await rename(staged, published).catch(async (error: NodeJS.ErrnoException) => {
      // staging 中没有该 root（本次构建未产出）时跳过，其余错误上抛
      if (error.code !== "ENOENT") throw error;
    });
  }

  await rm(staging, { recursive: true, force: true });
}
```

- [ ] **Step 4: 实现 `cli.ts`**

```ts
import {
  bookSchema,
  collectionSchema,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildLocalSources, type LocalSources } from "./emit-local-sources.js";
import { buildSkillFiles } from "./emit-dist-skills.js";
import { loadFixture } from "./load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
import { writeAll, type OutputFile } from "./write-outputs.js";

export type CompileOptions = {
  readonly fixtureRoot?: string;
  readonly outRoot?: string;
  /** 正式发布构建。为 true 时拒绝 synthetic fixture。见规格 §7.5。 */
  readonly release?: boolean;
};

/**
 * 写盘前用运行时 Schema 复校一次。
 * 构造函数的类型标注不能替代它——TypeScript 不校验 refine 规则，
 * 也拦不住 Omit/展开写法漏字段。这是"产物不符合自己 Schema"那类 bug 的唯一防线。
 */
function validateOutputs(data: DistData, localSources: LocalSources): void {
  collectionSchema.parse(data.collection);
  for (const book of data.books) bookSchema.parse(book);
  for (const node of data.nodes) knowledgeNodeSchema.parse(node);
  for (const edge of data.edges) knowledgeEdgeSchema.parse(edge);
  for (const span of data.sources) sourceSpanSchema.parse(span);
  portableExcerptRegistrySchema.parse(data.excerptRegistry);
  for (const book of localSources.books) {
    localSourceBookIndexSchema.parse(book.index);
    for (const chapter of book.chapters) localSourceChapterSchema.parse(chapter.shard);
  }
}

export async function compile(options: CompileOptions = {}): Promise<void> {
  const fixtureRoot = options.fixtureRoot ?? "fixtures/ui/minimal";
  const outRoot = options.outRoot ?? ".";

  const fixture = await loadFixture(fixtureRoot);
  if (options.release && fixture.dataOrigin === "synthetic_fixture") {
    throw new Error(
      "正式构建拒绝 dataOrigin=synthetic_fixture 的输入；fixture 只能用于 UI 与组件开发。",
    );
  }

  const localSources = buildLocalSources(fixture);
  const fingerprints = Object.fromEntries(
    localSources.books.map((book) => [book.bookKey, book.fingerprint]),
  );
  const data = buildDistData(fixture, {
    localSourceFingerprints: fingerprints,
  });

  validateOutputs(data, localSources);

  const collectionDir = `${DIST_DATA_DIR}/collections/${fixture.routeKey}`;

  const files: OutputFile[] = [
    {
      path: `${DIST_DATA_DIR}/index.json`,
      contents: canonicalJsonFile({
        schemaVersion: 1,
        collections: [
          {
            routeKey: fixture.routeKey,
            name: data.collection.name,
            bookCount: data.books.length,
            presentationCount: 0,
            crossBookEdgeCount: data.edges.filter((edge) => edge.crossBook).length,
            hasSkill: true,
          },
        ],
      }),
    },
    { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(data.collection) },
    { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(data.nodes) },
    { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(data.edges) },
    { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(data.sources) },
    {
      path: `${collectionDir}/excerpt-registry.json`,
      contents: canonicalJsonFile(data.excerptRegistry),
    },
    ...data.books.map((book) => ({
      path: `${DIST_DATA_DIR}/books/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...buildSkillFiles(fixture, data).map((file) => ({
      path: `${DIST_SKILLS_DIR}/${fixture.routeKey}/${file.path}`,
      contents: file.contents,
    })),
    {
      path: `${LOCAL_SOURCES_DIR}/index.json`,
      contents: canonicalJsonFile(localSources.rootIndex),
    },
    ...localSources.books.flatMap((book) => [
      {
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      },
      ...book.chapters.map((chapter) => ({
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`,
        contents: chapter.contents,
      })),
    ]),
  ];

  await writeAll(outRoot, files);
}

const isEntrypoint = process.argv[1]?.endsWith("cli.ts") || process.argv[1]?.endsWith("cli.js");
if (isEntrypoint) {
  const args = process.argv.slice(2);
  const readFlag = (name: string): string | undefined => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
  };
  await compile({
    fixtureRoot: readFlag("fixture"),
    outRoot: readFlag("out"),
    release: args.includes("--release"),
  });
  console.log("compile: done");
}
```

- [ ] **Step 5: 运行确认通过**

Run: `npx vitest run packages/compiler/src/cli.test.ts`
Expected: PASS，8 tests。

- [ ] **Step 6: 手动跑一次完整链路**

```bash
npx tsx packages/compiler/src/cli.ts --fixture fixtures/ui/minimal --out .
```

Expected: 输出 `compile: done`；生成 `dist/data/`、`dist/skills/`、`local-sources/` 三棵树。

```bash
git status --short
```

Expected: 无 `dist/` 与 `local-sources/` 条目——Task 1 的 `.gitignore` 生效。

- [ ] **Step 7: 提交**

```bash
git add packages/compiler/src/write-outputs.ts packages/compiler/src/cli.ts packages/compiler/src/cli.test.ts
git commit -m "feat(compiler): add cli writing all three runtime partitions"
```

---

## Task 22：Python — Parser 包骨架与命令桩

对应规格 [§8.1](../product/product-spec.md)：`analyze` 是入库资格预检，`build` 内部强制执行同一预检。

**Files:**
- Create: `parser/pyproject.toml`
- Create: `parser/.python-version`
- Create: `parser/uv.lock`
- Create: `parser/books_to_kg/__init__.py`
- Create: `parser/books_to_kg/cli.py`
- Test: `parser/tests/test_cli.py`

- [ ] **Step 1: 固定 Python 3.12 并创建 `parser/pyproject.toml`**

`parser/.python-version`：

```text
3.12
```

```toml
[project]
name = "books-to-kg"
version = "0.0.0"
requires-python = ">=3.12,<3.13"
dependencies = []

[project.scripts]
books-to-knowledge-graph = "books_to_kg.cli:main"

[build-system]
requires = ["setuptools>=68"]
build-backend = "setuptools.build_meta"

[tool.pytest.ini_options]
testpaths = ["tests"]

[dependency-groups]
dev = ["pytest>=8,<9"]
```

在仓库根执行：

```fish
uv lock --directory parser
uv sync --directory parser
uv run --directory parser python --version
```

Expected：生成 `parser/uv.lock`，Python 版本输出为 3.12.x。

- [ ] **Step 2: 写失败测试**

`parser/tests/test_cli.py`:

```python
import pytest

from books_to_kg.cli import NotImplementedInPhase, build_parser, main


def test_parser_exposes_core_commands():
    parser = build_parser()
    args = parser.parse_args(["analyze", "data/books/negotiation"])
    assert args.command == "analyze"
    assert args.inputs == ["data/books/negotiation"]


def test_build_accepts_multiple_inputs_and_globs():
    parser = build_parser()
    args = parser.parse_args(["build", "a.epub", "b.epub"])
    assert args.inputs == ["a.epub", "b.epub"]


def test_update_accepts_a_route_key():
    parser = build_parser()
    args = parser.parse_args(["update", "negotiation-strategy--a13f2c"])
    assert args.command == "update"
    assert args.target == "negotiation-strategy--a13f2c"

def test_resolve_requires_collection_source_and_context():
    parser = build_parser()
    args = parser.parse_args([
        "resolve",
        "--collection",
        "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
        "--source",
        "fixture-alpha/deadlock-peripheral-issues",
        "--context",
        "span",
    ])
    assert args.command == "resolve"
    assert args.context == "span"

@pytest.mark.parametrize("argv", [["analyze", "x"], ["build", "x"], ["update", "x"]])
def test_commands_fail_loudly_until_p0_b(argv):
    with pytest.raises(NotImplementedInPhase) as excinfo:
        main(argv)
    assert "P0-B" in str(excinfo.value)


def test_resolve_fails_loudly_until_p0_d1():
    argv = [
        "resolve",
        "--collection",
        "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
        "--source",
        "fixture-alpha/deadlock-peripheral-issues",
        "--context",
        "span",
    ]
    with pytest.raises(NotImplementedInPhase) as excinfo:
        main(argv)
    assert "P0-D1" in str(excinfo.value)
```

- [ ] **Step 3: 运行确认失败**

```fish
uv run --directory parser pytest
```

Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg'`。

- [ ] **Step 4: 实现**

`parser/books_to_kg/__init__.py`:

```python
__all__ = ["__version__"]
__version__ = "0.0.0"
```

`parser/books_to_kg/cli.py`:

```python
"""books-to-knowledge-graph 命令行入口。

P0-A 只建立命令表面与参数合同；真实解析能力在 P0-B、本地来源解析在 P0-D1 落地。
命令桩显式抛错，不返回看似成功的空结果——静默成功比失败更难排查。
"""

from __future__ import annotations

import argparse
import sys


class NotImplementedInPhase(RuntimeError):
    """当前阶段尚未实现的能力。"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="books-to-knowledge-graph")
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze", help="入库资格预检，只生成 Book Package 与解析报告")
    analyze.add_argument("inputs", nargs="+", help="目录、文件或 glob")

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


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv if argv is not None else sys.argv[1:])
    phase = "P0-D1" if args.command == "resolve" else "P0-B"
    raise NotImplementedInPhase(
        f"`{args.command}` 将在 {phase} 实现。"
        " P0-A 只建立命令合同。"
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
```

- [ ] **Step 5: 运行确认通过**

```fish
uv run --directory parser pytest
```

Expected: PASS，8 tests。

- [ ] **Step 6: 提交**

```fish
git add parser/.python-version parser/pyproject.toml parser/uv.lock parser/books_to_kg parser/tests
git commit -m "feat(parser): add python package skeleton with command contracts"
```

---

## Task 23：Web — 应用外壳与路由占位

对应规格 [§4.3](../product/product-spec.md) 路由表与 [§8.7](../product/product-spec.md) 前端合同。

**Files:**
- Create: `packages/web/package.json`、`vite.config.ts`、`index.html`、`tsconfig.json`
- Create: `packages/web/src/main.tsx`、`routes.tsx`、`data-paths.ts`
- Create: `packages/web/src/pages/*.tsx`
- Test: `packages/web/src/routes.test.tsx`

- [ ] **Step 1: 先创建 workspace 文件，再安装依赖**

`npm install --workspace @bkg/web` 要求该 workspace 已存在，所以 `package.json` 必须先写。

`packages/web/package.json`:

```json
{
  "name": "@bkg/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "dependencies": {
    "@bkg/schema": "*"
  }
}
```

`packages/web/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "composite": false,
    "resolveJsonModule": true,
    "noEmit": true
  },
  "include": ["src"],
  "references": [{ "path": "../schema" }]
}
```

然后安装：

```bash
npm install react react-dom react-router-dom i18next react-i18next --workspace @bkg/web
npm install -D vite @vitejs/plugin-react sirv jsdom @testing-library/react \
  @testing-library/jest-dom --workspace @bkg/web
```

Run: `npm ls --workspace @bkg/web --depth 0`
Expected: 列出 react、react-dom、react-router-dom、i18next、react-i18next，无
`UNMET DEPENDENCY`；开发依赖中包含 `sirv`。

- [ ] **Step 2: 写失败测试**

`packages/web/src/routes.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { routes } from "./routes.js";
import { DIST_DATA_BASE, LOCAL_SOURCES_BASE } from "./data-paths.js";

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe("routes", () => {
  it("lands on the collection list", () => {
    renderAt("/collections");
    expect(screen.getByTestId("page-collection-list")).toBeTruthy();
  });

  it("redirects the root to the collection list", () => {
    renderAt("/");
    expect(screen.getByTestId("page-collection-list")).toBeTruthy();
  });

  it("routes the canvas through the unified explore page", () => {
    renderAt("/collections/fixture-collection--f00001/explore/knowledge-canvas?preset=full-graph");
    expect(screen.getByTestId("page-explore")).toBeTruthy();
  });

  it("exposes every spec route", () => {
    const paths = routes.flatMap((route) => route.children?.map((child) => child.path) ?? []);
    expect(paths).toEqual(
      expect.arrayContaining([
        "collections",
        "collections/:routeKey",
        "collections/:routeKey/books/:bookKey",
        "collections/:routeKey/graph",
        "collections/:routeKey/connections",
        "collections/:routeKey/explore/:viewKey",
        "collections/:routeKey/skill",
        "collections/:routeKey/sources",
      ]),
    );
  });
});

describe("data paths", () => {
  it("separates publishable data from local-only sources", () => {
    expect(DIST_DATA_BASE).toBe("/data");
    expect(LOCAL_SOURCES_BASE).toBe("/local-sources");
    expect(LOCAL_SOURCES_BASE.startsWith(DIST_DATA_BASE)).toBe(false);
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run packages/web/src/routes.test.tsx`
Expected: FAIL，无法解析 `./routes.js`。

- [ ] **Step 4: 实现**

`packages/web/src/data-paths.ts`:

```ts
/**
 * 前端只读取 dist/：知识数据来自 dist/data，本地原文来自与 dist 平级的 local-sources。
 * 前端不读取 compiled/、curation/ 或原始书籍。见规格 §8.7。
 */
export const DIST_DATA_BASE = "/data";
export const LOCAL_SOURCES_BASE = "/local-sources";
```

`packages/web/src/pages/Placeholder.tsx`:

```tsx
/**
 * 纯路由占位容器，不输出临时用户文案。
 * Task 24 初始化 i18n 后，后续真实页面的第一条可见文案就必须走 t()。
 */
export function Placeholder({ testId }: { testId: string }) {
  return <main data-testid={testId} />;
}
```

`packages/web/src/routes.tsx`:

```tsx
import { Navigate, type RouteObject } from "react-router-dom";
import { Placeholder } from "./pages/Placeholder.js";

/** 路由表对应规格 §4.3。P0-A 只建立占位页，真实页面在 P0-E1/E2。 */
export const routes: RouteObject[] = [
  {
    path: "/",
    children: [
      { index: true, element: <Navigate to="/collections" replace /> },
      { path: "collections", element: <Placeholder testId="page-collection-list" /> },
      { path: "collections/:routeKey", element: <Placeholder testId="page-overview" /> },
      { path: "collections/:routeKey/books/:bookKey", element: <Placeholder testId="page-book" /> },
      { path: "collections/:routeKey/graph", element: <Placeholder testId="page-graph" /> },
      { path: "collections/:routeKey/connections", element: <Placeholder testId="page-connections" /> },
      { path: "collections/:routeKey/explore/:viewKey", element: <Placeholder testId="page-explore" /> },
      { path: "collections/:routeKey/skill", element: <Placeholder testId="page-skill" /> },
      { path: "collections/:routeKey/sources", element: <Placeholder testId="page-sources" /> },
    ],
  },
];
```

`packages/web/src/main.tsx`:

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { routes } from "./routes.js";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={createBrowserRouter(routes)} />
  </StrictMode>,
);
```

`packages/web/vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import sirv from "sirv";
import { defineConfig, type Plugin } from "vite";

/** 把仓库根 local-sources/ 只挂载到开发服务器；vite build 不复制该目录。 */
function localSourcesPlugin(): Plugin {
  return {
    name: "books-to-knowledge-graph-local-sources",
    apply: "serve",
    configureServer(server) {
      const root = fileURLToPath(new URL("../../local-sources/", import.meta.url));
      server.middlewares.use("/local-sources", sirv(root, { dev: true, etag: true }));
    },
  };
}

export default defineConfig({
  plugins: [react(), localSourcesPlugin()],
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"] },
});
```

`server.fs.allow` 本身不会建立 URL 挂载，因此不能用它替代中间件。生产构建不注册该插件，
`local-sources/` 也不会进入 `dist/`。

`packages/web/src/test-setup.ts`:

```ts
import "@testing-library/jest-dom/vitest";
```

`packages/web/index.html`:

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Books to Knowledge Graph</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 5: 用 Vitest 2 的 workspace 文件区分运行环境**

项目 pin 的是 Vitest 2，**没有** `test.projects`（那是 Vitest 3+）。Vitest 2 用根目录的
`vitest.workspace.ts`（见 [Vitest 2 Workspace 文档](https://v2.vitest.dev/guide/workspace)）。

创建 `vitest.workspace.ts`:

```ts
import react from "@vitejs/plugin-react";
import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  {
    test: {
      name: "node",
      include: ["packages/{schema,compiler}/src/**/*.test.ts"],
      environment: "node",
    },
  },
  {
    plugins: [react()],
    test: {
      name: "web",
      include: ["packages/web/src/**/*.test.{ts,tsx}"],
      environment: "jsdom",
      setupFiles: ["./packages/web/src/test-setup.ts"],
    },
  },
]);
```

同时**删除** Task 2 创建的根 `vitest.config.ts`——workspace 文件存在时它会被忽略，留着只会
让人误以为 include 规则在那里维护：

```bash
rm vitest.config.ts
```

- [ ] **Step 6: 运行确认通过**

Run: `npm test`
Expected: 全部 PASS，含 web 的 5 tests。

- [ ] **Step 7: 提交**

```bash
git add packages/web/ vitest.workspace.ts package.json package-lock.json
git rm --cached vitest.config.ts
git commit -m "feat(web): add app shell, spec routes and tier-separated data paths"
```

---

## Task 24：Web — i18n 基础设施与禁硬编码

对应规格 [§5.4](../product/product-spec.md) 与 [§14](../product/product-spec.md)：组件中不得硬编码用户可见文案，缺 translation key 时测试失败。

**Files:**
- Create: `packages/web/src/i18n/index.ts`
- Create: `packages/web/src/i18n/locales/{zh-CN,en-US}/{common,navigation,relations,knowledge}.json`
- Create: `eslint.config.js`
- Test: `packages/web/src/i18n/i18n.test.ts`

- [ ] **Step 1: 安装依赖**

```bash
npm install -D eslint eslint-plugin-i18next typescript-eslint @eslint/js
```

`i18next` 与 `react-i18next` 已在 Task 23 随第一个调用 `t()` 的组件安装；本步骤只补
静态检查依赖。

- [ ] **Step 2: 写失败测试**

`packages/web/src/i18n/i18n.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { LOCALES, NAMESPACES, resources, missingKeys } from "./index.js";
import { RELATION_TYPE_KEYS } from "./relation-keys.js";

describe("i18n resources", () => {
  it("ships both locales", () => {
    expect(LOCALES).toEqual(["zh-CN", "en-US"]);
  });

  it("has no missing keys in any locale", () => {
    expect(missingKeys()).toEqual([]);
  });

  it("maps all fourteen semantic relation types to translation keys", () => {
    expect(Object.keys(RELATION_TYPE_KEYS)).toHaveLength(14);
    for (const key of Object.values(RELATION_TYPE_KEYS)) {
      expect(resources["zh-CN"].relations).toHaveProperty(key.replace("relations.", ""));
      expect(resources["en-US"].relations).toHaveProperty(key.replace("relations.", ""));
    }
  });

  it("keeps the collection state out of the relation map", () => {
    expect(Object.keys(RELATION_TYPE_KEYS)).not.toContain("no_reliable_connection");
  });

  it("covers every namespace in both locales", () => {
    for (const locale of LOCALES) {
      for (const namespace of NAMESPACES) {
        expect(resources[locale]).toHaveProperty(namespace);
      }
    }
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run packages/web/src/i18n/i18n.test.ts`
Expected: FAIL，无法解析 `./index.js`。

- [ ] **Step 4: 创建语言资源**

`packages/web/src/i18n/locales/zh-CN/common.json`:

```json
{ "appName": "Books to Knowledge Graph", "open": "打开", "back": "返回" }
```

`packages/web/src/i18n/locales/en-US/common.json`:

```json
{ "appName": "Books to Knowledge Graph", "open": "Open", "back": "Back" }
```

`packages/web/src/i18n/locales/zh-CN/navigation.json`:

```json
{
  "page": {
    "collectionList": "Collections",
    "overview": "概览",
    "book": "单书知识地图",
    "graph": "知识画布",
    "connections": "书间关联",
    "explore": "探索",
    "skill": "Collection Skill",
    "sources": "来源"
  }
}
```

`packages/web/src/i18n/locales/en-US/navigation.json`:

```json
{
  "page": {
    "collectionList": "Collections",
    "overview": "Overview",
    "book": "Book Map",
    "graph": "Knowledge Canvas",
    "connections": "Connections",
    "explore": "Explore",
    "skill": "Collection Skill",
    "sources": "Sources"
  }
}
```

`packages/web/src/i18n/locales/zh-CN/relations.json`:

```json
{
  "commonQuestion": "共答一问",
  "sharedDomain": "同一领域",
  "convergentConclusion": "结论趋同",
  "complementaryCombination": "互补搭配",
  "knowledgeToAction": "知行递进",
  "differentMethodsSameGoal": "殊途同归",
  "differentLevels": "层级有别",
  "multiplePerspectives": "视角多元",
  "differentContexts": "场景各异",
  "conditionLimits": "条件约束",
  "supports": "提供佐证",
  "diverges": "观点分歧",
  "contradicts": "相互矛盾",
  "partialOverlap": "部分交叉"
}
```

`packages/web/src/i18n/locales/en-US/relations.json`:

```json
{
  "commonQuestion": "Same question",
  "sharedDomain": "Shared domain",
  "convergentConclusion": "Convergent",
  "complementaryCombination": "Complementary",
  "knowledgeToAction": "Knowledge to action",
  "differentMethodsSameGoal": "Different paths",
  "differentLevels": "Different levels",
  "multiplePerspectives": "Multiple perspectives",
  "differentContexts": "Different contexts",
  "conditionLimits": "Condition limits",
  "supports": "Supports",
  "diverges": "Diverges",
  "contradicts": "Contradicts",
  "partialOverlap": "Partial overlap"
}
```

`packages/web/src/i18n/locales/zh-CN/knowledge.json`:

```json
{
  "provenance": { "authorExplicit": "作者观点", "authorImplied": "原文推断", "aiSynthesis": "AI 综合" },
  "nodeType": {
    "question": "问题", "claim": "观点", "principle": "原理", "method": "方法", "step": "步骤",
    "condition": "适用条件", "case": "案例", "limitation": "限制", "objection": "反对意见",
    "open_question": "未解决问题"
  },
  "mark": { "aiNamed": "AI", "aiSynthesis": "AI" },
  "nodeCard": {
    "accessibleName": "{{title}}。{{titleSourceNote}}{{nodeType}}，{{provenance}}，来自{{book}}",
    "accessibleNameSynthesis": "{{title}}。{{titleSourceNote}}{{nodeType}}，{{provenance}}，综合自多本书",
    "aiNamed": "AI 命名，本书未直接使用此名称。"
  },
  "source": { "paragraphRange": "段落 {{start}}–{{end}}", "localOnly": "仅本地可用" }
}
```

`packages/web/src/i18n/locales/en-US/knowledge.json`:

```json
{
  "provenance": { "authorExplicit": "Author", "authorImplied": "Inferred", "aiSynthesis": "Synthesis" },
  "nodeType": {
    "question": "Question", "claim": "Claim", "principle": "Principle", "method": "Method",
    "step": "Step", "condition": "Condition", "case": "Case", "limitation": "Limitation",
    "objection": "Objection", "open_question": "Open question"
  },
  "mark": { "aiNamed": "AI", "aiSynthesis": "AI" },
  "nodeCard": {
    "accessibleName": "{{title}}. {{titleSourceNote}}{{nodeType}}, {{provenance}}, from {{book}}",
    "accessibleNameSynthesis": "{{title}}. {{titleSourceNote}}{{nodeType}}, {{provenance}}, synthesised across books",
    "aiNamed": "AI-generated name; not used verbatim in this book. "
  },
  "source": { "paragraphRange": "Paragraphs {{start}}–{{end}}", "localOnly": "Local only" }
}
```

- [ ] **Step 5: 实现 `relation-keys.ts` 与 `index.ts`**

`packages/web/src/i18n/relation-keys.ts`:

```ts
/** SemanticRelationType → translation key。CollectionConnectionState 刻意不在此表。见规格 §5.4。 */
export const RELATION_TYPE_KEYS = {
  common_question: "relations.commonQuestion",
  shared_domain: "relations.sharedDomain",
  convergent_conclusion: "relations.convergentConclusion",
  complementary_combination: "relations.complementaryCombination",
  knowledge_to_action: "relations.knowledgeToAction",
  different_methods_same_goal: "relations.differentMethodsSameGoal",
  different_levels: "relations.differentLevels",
  multiple_perspectives: "relations.multiplePerspectives",
  different_contexts: "relations.differentContexts",
  condition_limits: "relations.conditionLimits",
  supports: "relations.supports",
  diverges: "relations.diverges",
  contradicts: "relations.contradicts",
  partial_overlap: "relations.partialOverlap",
} as const;
```

`packages/web/src/i18n/index.ts`:

```ts
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import zhCommon from "./locales/zh-CN/common.json";
import zhNavigation from "./locales/zh-CN/navigation.json";
import zhRelations from "./locales/zh-CN/relations.json";
import zhKnowledge from "./locales/zh-CN/knowledge.json";
import enCommon from "./locales/en-US/common.json";
import enNavigation from "./locales/en-US/navigation.json";
import enRelations from "./locales/en-US/relations.json";
import enKnowledge from "./locales/en-US/knowledge.json";

export const LOCALES = ["zh-CN", "en-US"] as const;
export const NAMESPACES = ["common", "navigation", "relations", "knowledge"] as const;

export const resources = {
  "zh-CN": { common: zhCommon, navigation: zhNavigation, relations: zhRelations, knowledge: zhKnowledge },
  "en-US": { common: enCommon, navigation: enNavigation, relations: enRelations, knowledge: enKnowledge },
} as const;

function flatten(value: unknown, prefix = ""): string[] {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      flatten(child, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

/** 任一 locale 缺 key 都会被列出；测试断言其为空数组。见规格 §14。 */
export function missingKeys(): string[] {
  const perLocale = LOCALES.map((locale) => new Set(flatten(resources[locale])));
  const union = new Set(perLocale.flatMap((keys) => [...keys]));
  const missing: string[] = [];
  for (const key of [...union].sort()) {
    LOCALES.forEach((locale, index) => {
      if (!perLocale[index]!.has(key)) missing.push(`${locale}:${key}`);
    });
  }
  return missing;
}

/**
 * 导出初始化 Promise，不要 `void` 丢弃。
 * `await import("./i18n/index.js")` 只保证模块求值完成，不保证 i18next 初始化完成——
 * 丢弃 Promise 会让测试偶发拿到 key 而不是译文。消费方 await `i18nReady`。
 */
export const i18nReady = i18next.use(initReactI18next).init({
  resources,
  lng: "zh-CN",
  fallbackLng: "zh-CN",
  ns: [...NAMESPACES],
  defaultNS: "common",
  interpolation: { escapeValue: false },
  // 资源内联，无需异步加载；显式声明避免 Suspense 介入渲染时序
  react: { useSuspense: false },
});

export default i18next;
```

- [ ] **Step 6: 配置禁硬编码 lint**

根 `eslint.config.js`:

```js
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/web/src/**/*.tsx"],
    plugins: { i18next },
    rules: { "i18next/no-literal-string": ["error", { markupOnly: true }] },
  },
  {
    // 测试不是用户可见文案，夹具字符串不该被迫走 t()
    files: ["packages/web/src/**/*.test.tsx"],
    rules: { "i18next/no-literal-string": "off" },
  },
  {
    // display 只用于渲染，禁止定位与迁移代码导入。见规格 §7.3。
    files: ["packages/compiler/src/{load-fixture,ids,fingerprint}.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["**/source-display*"], message: "定位与迁移代码不得访问 display 字段" }] },
      ],
    },
  },
  { ignores: ["dist/**", "local-sources/**", "compiled/**", "**/node_modules/**"] },
);
```

- [ ] **Step 7: 验证 lint 规则真的会触发**

```bash
printf 'export const Bad = () => <div>硬编码中文</div>;\n' > packages/web/src/__lint-probe.tsx
npx eslint packages/web/src/__lint-probe.tsx
```

Expected: 报 `i18next/no-literal-string` 错误。然后删除探针：

```bash
rm packages/web/src/__lint-probe.tsx
```

- [ ] **Step 8: 在 `main.tsx` 等待 i18n 初始化**

在任何 React 组件渲染之前等待初始化完成。`packages/web/src/main.tsx` 改为：

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { i18nReady } from "./i18n/index.js";
import { routes } from "./routes.js";

await i18nReady;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={createBrowserRouter(routes)} />
  </StrictMode>,
);
```

`Placeholder` 刻意不输出任何用户可见文案（纯路由容器），因此**不能**用渲染断言验证翻译。
改为直接断言初始化完成与 `t()` 真的返回译文——新建
`packages/web/src/i18n/runtime.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import i18next, { i18nReady } from "./index.js";

describe("i18n runtime", () => {
  it("finishes initialisation before anything renders", async () => {
    await i18nReady;
    expect(i18next.isInitialized).toBe(true);
  });

  it("returns translations rather than echoing keys", async () => {
    await i18nReady;
    expect(i18next.t("navigation:page.collectionList")).toBe("Collections");
    expect(i18next.t("navigation:page.overview")).toBe("概览");
    expect(i18next.t("navigation:page.overview")).not.toBe("page.overview");
  });

  it("interpolates the paragraph range template", async () => {
    await i18nReady;
    expect(i18next.t("knowledge:source.paragraphRange", { start: 42, end: 44 })).toBe(
      "段落 42–44",
    );
  });
});
```

> 渲染层的翻译验证由 Task 25 的节点卡 accessible name 断言承担——那是 P0-A 里唯一真正
> 输出用户可见文案的组件。

- [ ] **Step 9: 运行确认通过**

Run: `npm test && npm run lint`
Expected: 全部 PASS。

- [ ] **Step 10: 提交**

```bash
git add packages/web/src/i18n packages/web/src/main.tsx eslint.config.js package.json package-lock.json
git commit -m "feat(web): add i18n infrastructure and no-hardcoded-string lint"
```

---

## Task 25：Web — a11y 基础与方向可配置 Overlay

对应规格 [§5.1](../product/product-spec.md)（accessible name、不创建独立 tab stop）、[§5.3](../product/product-spec.md)（移动端底部全屏 sheet）与 [§14](../product/product-spec.md)。

**Files:**
- Create: `packages/web/src/components/Overlay.tsx`
- Create: `packages/web/src/components/KnowledgeNodeCard.tsx`
- Test: `packages/web/src/components/a11y.test.tsx`

- [ ] **Step 1: 安装依赖**

```bash
npm install -D vitest-axe --workspace @bkg/web
```

- [ ] **Step 2: 写失败测试**

`packages/web/src/components/a11y.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Overlay } from "./Overlay.js";
import { KnowledgeNodeCard, type NodeCardModel } from "./KnowledgeNodeCard.js";
import { i18nReady } from "../i18n/index.js";

beforeAll(async () => {
  await i18nReady;
});

const node: NodeCardModel = {
  id: "n_aaaaaa",
  type: "method",
  title: "暂时搁置核心争议",
  summary: "主要议题无法推进时，先处理外围议题。",
  bookTitle: "Fixture Alpha",
  displayIndex: 1,
  provenance: "author_explicit",
  titleSource: "curated_label",
};

const synthesisNode: NodeCardModel = {
  id: "n_bbbbbb",
  type: "claim",
  title: "组合解决路径",
  summary: "先恢复推进，再重构争议问题。",
  bookTitle: null,
  displayIndex: null,
  provenance: "ai_synthesis",
  titleSource: "curated_label",
};

describe("Overlay", () => {
  it("renders the same component in both placements", () => {
    const { rerender } = render(<Overlay placement="side" open labelledBy="t"><p id="t">内容</p></Overlay>);
    expect(screen.getByRole("dialog").getAttribute("data-placement")).toBe("side");
    rerender(<Overlay placement="bottom-sheet" open labelledBy="t"><p id="t">内容</p></Overlay>);
    expect(screen.getByRole("dialog").getAttribute("data-placement")).toBe("bottom-sheet");
  });

  it("has no axe violations", async () => {
    const { container } = render(<Overlay placement="side" open labelledBy="t"><p id="t">内容</p></Overlay>);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("KnowledgeNodeCard", () => {
  it("folds title source, type, provenance and book into one accessible name", () => {
    render(<KnowledgeNodeCard node={node} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(name).toContain("暂时搁置核心争议");
    expect(name).toContain("AI 命名");
    expect(name).toContain("作者观点");
    expect(name).toContain("Fixture Alpha");
  });

  it("keeps the AI mark out of the tab order and out of the title text", () => {
    const { container } = render(<KnowledgeNodeCard node={node} />);
    expect(container.querySelectorAll("[tabindex]")).toHaveLength(0);
    expect(container.querySelector(".ai-mark")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("node-title").textContent).toBe("暂时搁置核心争议");
  });

  it("shows a provenance text label, not colour alone", () => {
    render(<KnowledgeNodeCard node={node} />);
    expect(screen.getByTestId("node-provenance").textContent).toBeTruthy();
  });

  it("renders an ai_synthesis node that belongs to no book", () => {
    render(<KnowledgeNodeCard node={synthesisNode} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(name).toContain("AI 综合");
    expect(name).toContain("综合自多本书");
    expect(name).not.toContain("来自");
  });

  it("builds the accessible name from one template, not concatenated fragments", () => {
    render(<KnowledgeNodeCard node={node} />);
    const name = screen.getByRole("button").getAttribute("aria-label") ?? "";
    // 模板决定语序与标点；片段拼接会在 en-US 下产生中文标点
    expect(name).toBe("暂时搁置核心争议。AI 命名，本书未直接使用此名称。方法，作者观点，来自Fixture Alpha");
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run packages/web/src/components/a11y.test.tsx`
Expected: FAIL，无法解析 `./Overlay.js`。

- [ ] **Step 4: 实现 `Overlay.tsx`**

```tsx
import type { ReactNode } from "react";

/**
 * 桌面右侧 Drawer 与移动底部全屏 sheet 是**同一个组件**的两种呈现，不是两个组件。
 *
 * P0-A 只固化两件事：
 *   1. `placement` 是组件入参，不是两套实现；
 *   2. dialog 语义（role / aria-modal / aria-labelledby）从第一版就正确。
 *
 * 焦点陷阱、关闭后焦点恢复、Escape 关闭和背景滚动锁定**属于 P0-E1**——它们需要真实的
 * 打开/关闭交互和可聚焦内容才能实现与测试，P0-A 没有任何页面会打开这个 Overlay。
 * 在这里写一个没有测试覆盖的半成品焦点管理，比明确推迟更糟。见规格 §5.3。
 */
export type OverlayPlacement = "side" | "bottom-sheet";

export function Overlay({
  placement,
  open,
  labelledBy,
  children,
}: {
  placement: OverlayPlacement;
  open: boolean;
  labelledBy: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      data-placement={placement}
      className={`overlay overlay--${placement}`}
    >
      {children}
    </div>
  );
}
```

- [ ] **Step 5: 实现 `KnowledgeNodeCard.tsx`**

```tsx
import { useTranslation } from "react-i18next";

import type { NodeType, ProvenanceNode, TitleSource } from "@bkg/schema";

export type NodeCardModel = {
  id: string;
  /** 覆盖全部 10 种 KnowledgeNode 类型，不是子集。 */
  type: NodeType;
  title: string;
  summary: string;
  /** ai_synthesis 节点不归属任何一本书，两个字段都为 null。见规格 §7.4。 */
  bookTitle: string | null;
  displayIndex: number | null;
  provenance: ProvenanceNode;
  titleSource: TitleSource;
};

const PROVENANCE_KEYS: Record<ProvenanceNode, string> = {
  author_explicit: "knowledge:provenance.authorExplicit",
  author_implied: "knowledge:provenance.authorImplied",
  ai_synthesis: "knowledge:provenance.aiSynthesis",
};

export function KnowledgeNodeCard({ node }: { node: NodeCardModel }) {
  const { t } = useTranslation();
  const provenanceLabel = t(PROVENANCE_KEYS[node.provenance]);
  const aiNamed = node.titleSource === "curated_label";

  // accessible name 用**整条插值模板**，不是拼接翻译片段——中英文的语序和标点不同，
  // join("。") 只是把硬编码从中文换成了中文标点。AI 标记不创建独立 tab stop。见规格 §5.1。
  const accessibleName = t(
    node.bookTitle === null
      ? "knowledge:nodeCard.accessibleNameSynthesis"
      : "knowledge:nodeCard.accessibleName",
    {
      title: node.title,
      titleSourceNote: aiNamed ? t("knowledge:nodeCard.aiNamed") : "",
      nodeType: t(`knowledge:nodeType.${node.type}`),
      provenance: provenanceLabel,
      book: node.bookTitle ?? "",
    },
  );

  return (
    <button type="button" className="knowledge-node" aria-label={accessibleName}>
      <span data-testid="node-provenance" className="node-provenance">
        {provenanceLabel}
      </span>
      <span data-testid="node-title" className="node-title">
        {node.title}
      </span>
      {aiNamed ? (
        <span className="ai-mark" aria-hidden="true">
          {t("knowledge:mark.aiNamed")}
        </span>
      ) : null}
      <span className="node-summary">{node.summary}</span>
    </button>
  );
}
```

- [ ] **Step 6: 运行确认通过**

Run: `npm test`
Expected: 全部 PASS。

- [ ] **Step 7: 提交**

```bash
git add packages/web/src/components package.json package-lock.json
git commit -m "feat(web): add accessible overlay and knowledge node card contracts"
```
---

## 任务索引

全部 25 个任务均已展开为可执行步骤，按顺序实施。

| Task | 内容 | 关键规格锚点 |
|---|---|---|
| 1 | `.gitignore` 受管理区块、LICENSE、第三方声明与许可全文 | 版权边界 §7.1 |
| 2 | npm workspace、TypeScript、Vitest 基础 | — |
| 3 | Schema：语义 key 规则与关系/节点/provenance 枚举 | §2.3.1、§2.3.2、§7.2 |
| 4 | Schema：SourceLocator / SourceSpan 与 `display` 类型隔离 | §7.3 |
| 5 | Schema：KnowledgeNode / KnowledgeEdge | §7.3、§7.4 |
| 6 | Schema：Book Package（manifest/chapters/paragraphs/anchors） | §8.2 |
| 7 | Schema：Book Map 策展 YAML | §7.2、§8.3 |
| 8 | Schema：`anchors.lock.json` / `identity.lock.json` | §7.2、§8.2 |
| 9 | Schema：Collection scoped ref + Canvas 语义预设 + MethodChain | §6.4、§6.6.2、§7.2 |
| 10 | Schema：运行时 Collection / Book / index + local-sources | §7.3、§8.7 |
| 11 | 工具：canonical JSON | §8.2 |
| 12 | 工具：grapheme 计数、可携带摘录预算、去重 registry | §7.3 可携带摘录预算 |
| 13 | 工具：确定性 UID 派生与碰撞检测 | §7.2 |
| 14 | 工具：`localSourceFingerprint` | §8.7 逐书版本配对 |
| 15 | Schema：Collection 级策展合同 | §8.5、§7.3 |
| 16 | 最小 synthetic fixture（2 书 / 4 节点 / 1 跨书边 / 4 来源 + 合成 lock） | §3.4、§13 P0-A |
| 17 | Compiler：三层分区常量 + fixture 加载与引用校验 | §8.7、§10.1 |
| 18 | Compiler：`dist/data` 投影 | §8.7 |
| 19 | Compiler：`local-sources` 章节分片与指纹配对 | §8.7 |
| 20 | Compiler：`dist/skills` 桩（锚点索引 references） | §8.7、版权边界 §4.2 |
| 21 | Compiler CLI + staging 无陈旧文件整树替换 + 端到端验收 | §13 P0-A、§7.5、§8.6 |
| 22 | Python：包骨架与 `analyze/build/update` 命令桩 | §8.1 |
| 23 | Web：应用外壳、规格路由、三层数据路径 | §4.3、§8.7 |
| 24 | Web：i18n 基础设施与禁硬编码 lint | §5.4、§14 |
| 25 | Web：a11y 基础与方向可配置 Overlay | §5.1、§5.3、§14 |

**跨任务一致性约定（实现时务必遵守）：**

- 节点 ID 形如 `n_` + 6 位十六进制；边 ID 形如 `e_` + 6 位十六进制；锚点 ID 形如 `pa_` + 小写字母数字。
- 所有落盘 JSON 一律经 Task 11 的 `canonicalJson()` 序列化，不写生成时间到核心产物。
- 所有长度限制一律用 Task 12 的 `countGraphemes()`，不用 `String.length`。
- Task 5 的 `[...edge.explanation].length` 在 Task 12 完成后替换为 `countGraphemes(edge.explanation)`。
- Compiler 输出目录常量只在 Task 17 的 `paths.ts` 中定义一次，其他模块一律导入。
- 所有产物写盘前必须经 Task 21 的 `validateOutputs()` 用运行时 Schema 复校；
  TypeScript 类型标注不校验 refine 规则，也拦不住展开写法漏字段。
- `packages/web` 下所有用户可见文案一律走 `t()`；测试文件豁免 lint，但组件不豁免。

---

## 阶段验收

全部任务完成后运行：

```fish
npm test
npm run typecheck
npm run lint
uv run --directory parser pytest -q
```

Expected: 全部通过。

```bash
npx tsx packages/compiler/src/cli.ts --fixture fixtures/ui/minimal --out .
```

Expected: 生成 `dist/data/`、`dist/skills/`、`local-sources/` 三棵树；`dist/data/books/fixture-alpha.json` 与 `local-sources/books/fixture-alpha/index.json` 的 `localSourceFingerprint` 相同；重复执行两次产物逐字节一致。

```fish
git status --short
for path in data .work compiled local-sources
  git check-ignore -q $path; or exit $status
end
echo "本地专属目录已全部忽略"
git ls-files data .work compiled local-sources
```

Expected：`git status` 无本地专属目录条目；逐路径 `git check-ignore -q` 全部返回 `0` 后打印确认；
`git ls-files` 输出为空——说明没有已被跟踪的本地专属文件（`.gitignore` 对已跟踪文件无效，
这条检查才是真正的防线）。

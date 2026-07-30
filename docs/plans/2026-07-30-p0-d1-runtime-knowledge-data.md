# P0-D1 实施计划：知识数据、身份候选与本地来源

> **给执行者：** 用 `subagent-driven-development` 逐 Task 实施。步骤用 `- [ ]` 追踪。

**目标：** 把 P0-C 已通过 Gate 1 的正式策展 YAML 编译成 E1 能直接渲染的运行时知识数据、
按章本地来源投影和 identity ledger 候选，并通过 Gate 2a。

**架构：** TypeScript 拥有编译与全部产物 Schema；Python 拥有 Book Package 访问与本地来源
解析。D1 只写 staging，不做正式发布——原子替换与权威账本推进属于 P0-D3。

**技术栈：** Node.js 20+、TypeScript、Zod、Vitest 2；Python 3.12、uv、pytest 8。

---

## 起点状态（已验证）

```text
npm test                        41 files · 459 passed
uv run --directory parser pytest 283 passed
```

`curation/` 中的正式策展数据：

| | advantage《优势谈判》 | harvard《哈佛商学院谈判课》 | 合计 |
|---|---|---|---|
| `items` | 13 | 11 | **24** |
| `sources` | 13 | 11 | **24** |
| `themes` | 5 | 3 | 8 |
| 书内 `relations` | 0 | 1（`followed_by`） | **1** |

`connections.yaml`：**4** 条跨书关系，全部通过 Gate 1。
Collection：`negotiation-strategy--a13f2c` / `019d02d4-8a10-7a68-bc37-12825b7b3caa`。

已经可用、D1 直接复用而不重写的部件：

| 部件 | 现状 |
|---|---|
| `loadCuration()` | 已返回 `CurationSnapshot`，含 `isolatedSourceRefs`、`curationFingerprint`、逐书内容指纹 |
| `inspectFormalLockSources()` | 已做 confirmed 锚点逐字段比对、连续同章、quoteHint 回源、`author_term` 校验 |
| `buildLocalSources()` | 已按章切片并按规格 §8.7 计算 `localSourceFingerprint` |
| `buildDistData()` | 已产出 nodes / sources / 跨书 edges / excerptRegistry，但只吃 fixture 形状 |
| `writeAll()` | 已先写 staging 再移动，`MANAGED_ROOTS` 已限定 |
| `identityLockSchema` | Schema 已定义（P0-A），无实现 |

---

## 本阶段不做的事

| 事项 | 归属 |
|---|---|
| Canvas runtime preset、ELK 坐标、MethodChain 运行时数据 | P0-D2 |
| `views/*.yaml` 与 `method-chain.yaml` 的编译 | P0-D2 |
| overview 的**语义推荐排序** | P0-D2（见决定三） |
| Collection Skill 生成、`dist/skills` 真实内容、安全扫描 | P0-D3 |
| 锚点漂移依赖闭包隔离、degraded 发布门槛 | P0-D3（见决定六） |
| 权威 `identity.lock.json` 推进 | P0-D3 |
| 原子替换、`build-report.json` | P0-D3 |
| 任何 UI 页面 | P0-E1 |
| `build` / `update` 命令的完整实现 | P0-F |

`build` 与 `update` 必须继续大声失败。D1 只增加一个内部编译命令。

---

## 关键设计决定

### 决定一：fixture 与正式策展共用一条编译代码路径

`buildDistData` 现在的签名是 `(fixture: LoadedFixture)`，而正式路径手上只有
`CurationSnapshot`。两者字段高度重叠但不相同。

**不要**加一条正式分支。两条分支意味着 fixture 测试全绿而正式构建全红，而 fixture 测试
恰恰是 CI 唯一能跑的那条（样书受版权保护、不在版本控制内）。

改为定义一个显式的编译输入类型，两个 loader 各自适配：

```ts
export type CompileInput = {
  readonly dataOrigin: "synthetic_fixture" | "formal_curation";
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly isolatedSourceRefs: readonly string[];
  readonly curationFingerprint: string;
};
```

`dataOrigin` 从 `fixture.json` 移到编译输入本身，正式路径恒为 `formal_curation`。
`--release` 拒绝 `synthetic_fixture` 的现有规则（规格 §7.5）继续生效，判断依据不变。

### 决定二：书内关系必须编译，edge id 的作用域是书

Gate 1 记录的可执行路径第二段引用了 `harvard/control-process-then-manage-audience`，
而当前 `buildDistData` 只从 `connections.yaml` 生成边、并把 `crossBook` 硬写成 `true`。
也就是说：**Gate 1 已经验证过的那条书内转移在运行时数据里根本不存在**，E1 的节点 Drawer
（规格 §6.7「书内与跨书关系列表来自以该节点为端点的 `edges.json` 条目」）会漏掉它。

这条缺口已在现有 fixture 上实测确认——`fixture-alpha/book-map.yaml` 声明了一条
`followed_by`，编译产物只有一条跨书边：

```text
declared book-internal relations: [ 'fixture-alpha/suspend-before-confirm' ]
compiled edges: [ { id: 'e_626bfb', type: 'complementary_combination', crossBook: true } ]
```

459 个测试全绿。也就是说这条声明**已经被静默丢弃很久了**，没有任何测试覆盖它。
Task 2 因此不需要新增 fixture 数据，只需要让现有数据被真正编译。

| 边 | id 作用域 | `crossBook` |
|---|---|---|
| `connections.yaml` 的跨书关系 | `deriveEdgeId(collection.id, connectionKey)` | `true` |
| `book-map.yaml` 的书内关系 | `deriveEdgeId(bookKey, relationKey)` | `false` |

作用域必须不同，否则两本书里同名的 relation key 会撞成同一个 id。跨书边两端必须落在
**不同**书，书内边两端必须落在**同一**书——两条都要显式校验，不能靠约定。

### 决定三：D1 的 overview 不发明「推荐」语义

规格 §6.2 说推荐连接卡来自 `connections.yaml` **和** `views/overview.yaml`，而 P0-C
没有生成任何 `views/*.yaml`。

D1 **不**替 Agent 排序。`views/overview.json` 输出**全部**连接摘要，按 `connectionKey`
字典序——确定性、零判断、可解释。"最多展示 3 条"是 E1 的渲染上限，不代表推荐。

也不加 `recommendedConnectionKeys: null` 这种占位字段：D2 编译 `views/overview.yaml`
时会引入真正的语义排序，届时再加字段即可。现在写一个必然被推翻的字段，只会让 E1 先写
一遍分支再删掉。

> 按"高价值类型优先"排序同样是**推荐启发式**，只是借了 Gate 1 的类型清单当外衣。
> 不做。

因此 E1 也**不能**把前 N 条叫「推荐关联」——那会把一个字典序当成编辑判断呈现给用户。
文案用中性的「书间关联」，等 D2 接入语义排序后再谈推荐。

### 决定四：两本账本、两个作用域，候选只进 staging

规格明确账本是**逐书 + Collection 两份**，各自放在自己的策展目录里：

```text
curation/books/<bookKey>/identity.lock.json        source label、item、书内 relation
curation/collections/<routeKey>/identity.lock.json 综合 item、跨书 relation、preset、method-chain
```

分开维护不是形式：`items` 的 key 是**书内局部 key**（`suspend-core-dispute`），两本书出现
同名 key 完全合法。合成一份账本会让它们互相覆盖，而覆盖的后果是运行时 id 指向别的知识项。

`identity.lock.next.json` 是**编译期内部状态**，写进独立的 staging 根后由 D3 原子替换
`curation/` 中的权威账本（规格 §7.2）。它**不能**进入 `dist/data`——那是可携带运行时数据，
前端不需要也不应该拿到账本。

候选写在自己的顶层目录里，镜像 `curation/` 的层级：

```text
identity-next/books/<bookKey>/identity.lock.next.json
identity-next/collections/<routeKey>/identity.lock.next.json
```

> **绝对不要**把 `curation` 加进 `writeAll` 的 `MANAGED_ROOTS`。那个函数对每个 managed root
> 执行 `rm(published, { recursive: true, force: true })` 再 `rename` 整棵树——加进去就会
> **删掉真实的 `curation/`**（两本书的 Book Map、anchor lock、collection.yaml、
> connections.yaml 全在里面，都是版本控制中的策展真源），只留下两个 `.next` 文件。
>
> `identity-next/` 是自己的根，整树替换正是想要的语义，且下面没有任何不可重建的东西。
> 它需要加进 `.gitignore`（与 `/compiled/`、`/local-sources/` 同类）。

D1 只写候选，权威账本一个字节都不碰。除首发 hash 的保留规则外，规格还要求三条：

| 情形 | 处理 |
|---|---|
| key 首次出现 | 追加为 `active`，`firstPublishedManifestHash` 取本次 manifest hash |
| key 已在权威账本中 | **原样保留**原 `firstPublishedManifestHash`——账本的全部意义就是运行时 id 不因重新编译而漂移 |
| key 曾发布但从当前 YAML 消失 | **自动**转为 `retired`，即使 Agent 忘了写 `retiredKeys` |
| `retired` key 再次出现 | **编译失败**。V1 不允许一个退休 key 静默指向新概念 |

第三条是关键：只处理 `retiredKeys` 等于信任 Agent 记得声明删除，而规格 §14 明文要求账本
"能检测 Agent 遗漏 `retiredKeys` 时发生的删除和后续 key 复用"。

权威账本不存在（首次构建）时全部按首次处理，此时不存在"消失"与"复用"。

### 决定五：`resolve` 的降级用规格既有的三个状态名，并区分「降级」与「错误」

规格 §6.10 已经给了状态名，不要另造一套：

| 状态 | 判断 | exit code |
|---|---|---|
| `ready` | 本地来源存在且逐书 `localSourceFingerprint` 匹配 | 0 |
| `unavailable` | 未发现项目，或 `local-sources/` 内没有这本书 | 3 |
| `mismatch` | 本地来源存在但指纹不同 | 4 |

**降级**（上表后两种）是运行环境问题：产物是对的，只是这台机器上没有可用的本地原文。
**错误**是产物或策展问题，不能混进降级：

- `dist/data` 缺失或损坏 → 结构错误。这不是"本地原文不可用"，是**连解析目标都不存在**；
- `sourceKey` 在 `sources.json` 中不存在 → 结构错误；
- 指纹相同却在章节切片里找不到 `anchorId` → 结构错误，产物内部不一致。

把结构错误报成降级，会让一次真正的编译 bug 表现为"换台机器就好了"。

两个接口细节按规格对齐：

- `--collection` 取**不可变 Collection UUID**（现有 CLI 的 help 就是这么写的，规格 §14
  也是 `resolve --collection <collectionId>`），不是 routeKey。UUID → routeKey 的映射由
  `dist/data/index.json` 提供；
- 规格 §13 写的是「**无法发现项目**或指纹不匹配时明确降级」，所以 CLI 从 cwd 向上寻找项目
  根，**不**新增 `--workspace` 公开合同。库函数仍接受显式根路径，测试用它，CLI 不暴露。

绝不允许用 `chapterKey` 或段落序号兜底定位（规格 §6.7 明文禁止）。

### 决定六：把 `DependencyIsolationRequiredError` 的阶段指向改成 D3

现有错误信息写的是「需要 P0-D1 计算依赖闭包后才能生成 dist」，但规格把锚点漂移依赖隔离
与 degraded 发布门槛放在 **D3**。D1 保持大声失败，但错误信息不能指向本阶段——那会让执行者
以为这是 D1 的欠账。

同理 `collection.json` 的 `sourceMaintenanceStatus` 在 D1 恒为 `null`。

### 决定七：所有书内关系都必须显式声明依据，结构关系也不例外

`knowledgeEdgeSchema.evidenceSourceKeys` 是 `.min(1)`——空数组过不了自己的 Schema。这不是
机械限制，而是产品原则 §2.2「连接必须有依据」的执行点。而 `bookMapRelationSchema`
**没有** evidence 字段，两者之间必须做一个决定。

一个诱人但错误的做法是：结构关系（`followed_by` / `branches_to`）的依据取两端节点
`sourceRefs` 的并集，理由是"这两步依次发生的依据就是两端各自的来源"。

**这个推导不成立。** 两端各自的来源只能证明这两个知识点各自存在，证明不了它们之间的
**先后**或**分支**关系。harvard 那条关系的说明写的是「掌控流程…决定了协议实质…接下来
自然要考虑如何表述…两步依次发生」——这个顺序主张需要一段真正谈到顺序的原文，而不是两个
端点来源的并集。并集恰恰是"编译器凭结构猜语义"，只是伪装得比较像。

因此：`bookMapRelationSchema` 增加 `evidenceSourceRefs`，**所有**书内关系都必填、非空，
不区分结构与语义。

代价是要改少量已提交数据（fixture 1 条 + harvard 1 条），比让 Compiler 编造依据可靠得多。

> 这会改变 `curationFingerprint`，进而让 `gate-1-negotiation-demo.md` 里记录的
> `sha256:4134…` 失效。按 P0-C 自己的规则，Schema 缺陷修复**不消耗** Gate 1 的策展轮次；
> 语义结论也没有变化（关系、类型、增量贡献判断都不动，只是把依据写明）。
> Task 2 需要重跑 evaluator 并更新报告里记录的指纹。

### 关于章节目录进入 `dist/`

规格 §6.3 要求单书页左侧显示"原始目录"，来自 Parser 的 `chapters.json`。因此
`dist/data/books/<bookKey>.json` 会包含**章节标题清单**。

这是有意为之，不是遗漏：

- `sources.json` 的 `display.chapterLabel` 从 P0-A 起就已把章节标题写进 `dist/`；
- 目录只含 `chapterKey` / `title` / `order`，**不含任何段落正文**；
- 章节标题是导航元数据，不计入 `portableExcerptPolicy` 引文预算，也不参与去重登记；
- 引文预算只约束正文摘录（规格 §8.2），这一点不因目录的加入而放宽。

---

## Task 列表

| # | Task | 规格依据 |
|---|---|---|
| 1 | 编译输入统一为 `CompileInput` | §7.5 |
| 2 | 书内关系编译为 KnowledgeEdge（含依据来路） | §2.2、§6.3、§6.7 |
| 3 | 节点与边引用的作用域校验 | §7.2 |
| 4 | 单书运行时数据 `dist/data/books/<bookKey>.json` | §6.3 |
| 5 | Collection 概览数据 `views/overview.json` | §6.2 |
| 6 | `dist/data/index.json`（含 `collectionId`） | §6.1、§14 |
| 7 | local-sources 接正式书籍与逐书指纹配对 | §8.7 |
| 8 | 摘录预算阻断编译 | §8.2、版权边界 |
| 9 | 三层分区边界校验 | §8.7 |
| 10 | 两份 identity ledger 候选 | §7.2 |
| 11 | staging 编译命令 `compile e1` | §13 P0-D1 |
| 12 | Python `resolve` 命令（UUID + 项目发现） | §6.10、§13、§14 |
| 13 | 重建与重复编译确定性 | Gate 2a |
| 14 | Gate 2a 端到端验收 | Gate 2a |

---

## Task 1：编译输入统一为 `CompileInput`

**Files:**
- Create: `packages/compiler/src/compile-input.ts`
- Create: `packages/compiler/src/compile-input.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-local-sources.ts`
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/cli.ts`

- [ ] **Step 1: 写失败测试**

`packages/compiler/src/compile-input.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { fixtureToCompileInput, curationToCompileInput } from "./compile-input.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

describe("compile input", () => {
  it("tags a fixture as synthetic so --release can still reject it", async () => {
    const input = fixtureToCompileInput(await loadFixture(FIXTURE));
    expect(input.dataOrigin).toBe("synthetic_fixture");
    expect(input.routeKey).toBe("fixture-collection--f00001");
  });

  it("carries the same field set from both adapters", async () => {
    /** 只跟硬编码列表比对会假通过：正式 adapter 漏一个字段时，列表照样匹配 fixture 那侧。
        两个 adapter 都真正调用，互相比对。 */
    const fromFixture = fixtureToCompileInput(await loadFixture(FIXTURE));
    const fromCuration = curationToCompileInput(fakeLoadedCuration());
    const shape = (value: object) => Object.keys(value).sort();
    expect(shape(fromCuration)).toEqual(shape(fromFixture));
    expect(fromCuration.dataOrigin).toBe("formal_curation");
  });

  it("marks only the fixture adapter as synthetic", async () => {
    /** dataOrigin 是 --release 拒绝 fixture 的唯一依据；两个 adapter 不能都给同一个值。 */
    expect(fixtureToCompileInput(await loadFixture(FIXTURE)).dataOrigin).not.toBe(
      curationToCompileInput(fakeLoadedCuration()).dataOrigin,
    );
  });
});
```

追加到 `packages/compiler/src/emit-dist-data.test.ts`：

```ts
  it("names P0-D3 as the owner of dependency isolation, not this stage", () => {
    const error = new DependencyIsolationRequiredError(["advantage/x"]);
    expect(error.message).toContain("P0-D3");
    expect(error.message).not.toContain("P0-D1");
  });

  it("stamps the d1 compiler contract into the publication fingerprint", async () => {
    const input = fixtureToCompileInput(await loadFixture(FIXTURE));
    const data = buildDistData(input);
    // contract 变了就必须让 fingerprint 变——否则 D1 与 A 的产物无法区分
    expect(data.excerptRegistry.publicationFingerprint).not.toBe(P0_A_FINGERPRINT);
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，`Cannot find module './compile-input.js'`。

- [ ] **Step 3: 实现 `compile-input.ts`**

```ts
import type { CollectionCuration, Connections } from "@bkg/schema";
import type { LoadedBook } from "./curation/load-curation.js";
import type { LoadedCuration } from "./curation/load-curation.js";
import type { LoadedFixture } from "./load-fixture.js";

/**
 * 编译器的唯一输入形状。fixture 与正式策展各自适配到它，
 * 下游只认这一种类型——两条编译分支会让 fixture 测试全绿而正式构建全红，
 * 而 fixture 是 CI 唯一能跑的那条（样书受版权保护，不在版本控制内）。
 */
export type CompileInput = {
  readonly dataOrigin: "synthetic_fixture" | "formal_curation";
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly isolatedSourceRefs: readonly string[];
  readonly curationFingerprint: string;
};

export function fixtureToCompileInput(fixture: LoadedFixture): CompileInput {
  return {
    dataOrigin: "synthetic_fixture",
    routeKey: fixture.routeKey,
    collection: fixture.collection,
    books: fixture.books,
    connections: fixture.connections,
    isolatedSourceRefs: fixture.isolatedSourceRefs,
    curationFingerprint: fixture.curationFingerprint,
  };
}

export function curationToCompileInput(curation: LoadedCuration): CompileInput {
  return {
    dataOrigin: "formal_curation",
    routeKey: curation.routeKey,
    collection: curation.collection,
    books: curation.books,
    connections: curation.connections,
    isolatedSourceRefs: curation.isolatedSourceRefs,
    curationFingerprint: curation.curationFingerprint,
  };
}
```

`loadFixture` 需要补齐 `curationFingerprint`（用 `computeCurationFingerprint` 对 fixture
快照计算即可，不新造算法）。

- [ ] **Step 4: 改 `emit-dist-data.ts` 与 `emit-local-sources.ts` 的签名**

`buildDistData(input: CompileInput, options)`、`buildLocalSources(input: CompileInput)`。
`fixture.` 前缀全部改为 `input.`。同时：

```ts
export class DependencyIsolationRequiredError extends Error {
  constructor(readonly sourceRefs: readonly string[]) {
    // 阶段归属按规格 §13：锚点漂移依赖隔离与 degraded 发布门槛属于 P0-D3。
    super(
      `存在 ${sourceRefs.length} 个待隔离来源；依赖闭包与 degraded 门槛由 P0-D3 实现，` +
        `当前阶段拒绝生成 dist`,
    );
    this.name = "DependencyIsolationRequiredError";
  }
}
```

```ts
  const publicationFingerprint = hashCanonical({
    compilerContract: "p0-d1",
    // ...其余字段不变
  });
```

- [ ] **Step 5: 运行确认通过**

Run: `npm test`
Expected: 全部通过，新增 5 tests。

- [ ] **Step 6: 提交**

```bash
git add packages/compiler/src
git commit -m "refactor(compiler): accept one compile input shape for fixture and curation"
```

---

## Task 2：书内关系编译为 KnowledgeEdge

**Files:**
- Modify: `packages/schema/src/book-map.ts`（加 `evidenceSourceRefs`，见决定七）
- Modify: `packages/schema/src/book-map.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `fixtures/ui/minimal/curation/books/fixture-alpha/book-map.yaml`
- Modify: `curation/books/harvard/book-map.yaml`
- Modify: `docs/product/gate-1-negotiation-demo.md`（刷新 `curationFingerprint`）

- [ ] **Step 1: 扩展 `bookMapRelationSchema`**

```ts
const bookMapRelationSchema = z
  .object({
    key: semanticKeySchema,
    from: semanticKeySchema,
    to: semanticKeySchema,
    type: knowledgeEdgeTypeSchema,
    explanation: z.string().min(1),
    provenance: provenanceEdgeSchema,
    /**
     * 决定七：所有书内关系都必须显式声明依据，结构关系也不例外。
     * 两端节点各自的来源只能证明两个知识点存在，证明不了它们之间的先后或分支关系。
     */
    evidenceSourceRefs: z.array(semanticKeySchema).min(1),
  })
  .strict();
```

`bookMapSchema` 已有的 `requireSourceRefs` 校验要扩展到 `relations` 的
`evidenceSourceRefs`，否则声明了不存在的 label 也能通过。

Schema 侧测试：

```ts
  it("requires evidence on every book-internal relation", () => {
    const bad = { ...bookMap, relations: [{ ...bookMap.relations[0]!, evidenceSourceRefs: [] }] };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });

  it("requires evidence on structural relations too", () => {
    /** 决定七：两端来源的并集证明不了先后关系。 */
    const structural = { ...bookMap.relations[0]!, type: "followed_by" };
    delete (structural as Record<string, unknown>).evidenceSourceRefs;
    expect(bookMapSchema.safeParse({ ...bookMap, relations: [structural] }).success).toBe(false);
  });

  it("rejects relation evidence pointing at an unknown source label", () => {
    const bad = {
      ...bookMap,
      relations: [{ ...bookMap.relations[0]!, evidenceSourceRefs: ["nope"] }],
    };
    expect(bookMapSchema.safeParse(bad).success).toBe(false);
  });
```

- [ ] **Step 2: 补齐两条已存在关系的依据**

`fixtures/ui/minimal/curation/books/fixture-alpha/book-map.yaml` 的
`suspend-before-confirm` 与 `curation/books/harvard/book-map.yaml` 的
`control-process-then-manage-audience` 各加一行 `evidenceSourceRefs`。

harvard 那条要选**真正谈到先后顺序**的那个 source label，不是随便挑一个端点来源。选定后在
提交信息里写清依据，因为这是一次语义判断——虽然不消耗 Gate 1 策展轮次，仍然是策展决定。

如果回读原文后找不到能够支持该先后关系的可靠来源，**不得**退回到两个端点来源的并集，也不得
仅凭「接下来自然要考虑」保留关系。此时必须删除该关系，或改写为原文实际支持的关系类型与说明，
随后重新生成 `curationFingerprint`、重跑 Gate 1 evaluator，并更新
`docs/product/gate-1-negotiation-demo.md`。只有通过更新后的 Gate 1，才能继续编译正式运行时数据。

- [ ] **Step 3: 写失败测试**

```ts
  it("compiles book-internal relations, not only cross-book connections", async () => {
    const data = buildDistData(fixtureToCompileInput(await loadFixture(FIXTURE)));
    const internal = data.edges.filter((edge) => !edge.crossBook);
    expect(internal).toHaveLength(1);
    expect(internal[0]!.type).toBe("followed_by");
  });

  it("scopes book-internal edge ids by book so identical keys in two books cannot collide", async () => {
    const data = buildDistData(fixtureToCompileInput(await loadFixture(FIXTURE)));
    const internal = data.edges.find((edge) => !edge.crossBook)!;
    expect(internal.id).toBe(deriveEdgeId("fixture-alpha", "suspend-before-confirm"));
    const cross = data.edges.find((edge) => edge.crossBook)!;
    expect(cross.id).not.toBe(deriveEdgeId("fixture-alpha", "suspend-before-confirm"));
  });

  it("carries the agent's declared evidence, never a derived union", async () => {
    const data = buildDistData(fixtureToCompileInput(await loadFixture(FIXTURE)));
    const internal = data.edges.find((edge) => !edge.crossBook)!;
    const declared = (await loadFixture(FIXTURE)).books
      .flatMap((book) => book.bookMap.relations)
      .find((relation) => relation.key === "suspend-before-confirm")!;
    expect(internal.evidenceSourceKeys).toEqual(
      declared.evidenceSourceRefs.map((ref) => `fixture-alpha/${ref}`),
    );
  });

  it("rejects a cross-book connection whose endpoints are in the same book", () => {
    expect(() => buildDistData(inputWithSameBookConnection())).toThrow("不同书");
  });
```

> **不要**为书内关系写"两端必须同书"的测试。`book-map.yaml` 的 `from`/`to` 是**书内局部
> key**，编译时两端都拼上当前 `bookKey`，跨书判断是恒假条件——那个测试永远不会失败，只会
> 让人误以为这条约束有覆盖。端点存在性由 Task 3 保证；两端属于不同书是 **Collection
> connection 层**才有意义的检查，那里的 `from`/`to` 是 scoped ref。

- [ ] **Step 4: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，书内边数量为 0。

- [ ] **Step 5: 实现**

```ts
/**
 * 节点 ref（`<bookKey>/<itemKey>`）→ 运行时 nodeId。
 * `connections.yaml` 与 `book-map.yaml` 都用 key 指向节点，而运行时 id 是派生的。
 */
function buildNodeIdIndex(books: readonly LoadedBook[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const book of books) {
    for (const item of book.bookMap.items) {
      const bookKey = book.manifest.bookKey;
      index.set(`${bookKey}/${item.key}`, deriveNodeId(bookKey, item.key));
    }
  }
  return index;
}

function bookKeyOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf("/"));
}

function buildEdges(input: CompileInput, nodeIdByRef: ReadonlyMap<string, string>): KnowledgeEdge[] {
  const edges: KnowledgeEdge[] = [];

  // 书内关系：作用域是书，crossBook=false。
  // from/to 是书内局部 key，两端必然同书——这里没有可检查的跨书条件。
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const relation of book.bookMap.relations) {
      const context = `书内关系 ${bookKey}/${relation.key}`;
      edges.push({
        id: deriveEdgeId(bookKey, relation.key),
        from: resolveNodeRef(nodeIdByRef, `${bookKey}/${relation.from}`, context, "from"),
        to: resolveNodeRef(nodeIdByRef, `${bookKey}/${relation.to}`, context, "to"),
        type: relation.type,
        explanation: relation.explanation,
        // Agent 声明的依据，不是编译器推导的并集（决定七）
        evidenceSourceKeys: relation.evidenceSourceRefs.map((ref) => `${bookKey}/${ref}`).sort(),
        provenance: relation.provenance,
        crossBook: false,
      });
    }
  }

  // 跨书关系：作用域是 Collection，crossBook=true。
  // 这里的 from/to 是 scoped ref，两端属于不同书才是真实约束。
  for (const connection of input.connections.connections) {
    const context = `跨书关系 ${connection.key}`;
    if (bookKeyOfRef(connection.from) === bookKeyOfRef(connection.to)) {
      throw new Error(`${context} 的两端必须在不同书`);
    }
    assertCrossBookEvidenceCoversBothEnds(connection);
    edges.push({
      id: deriveEdgeId(input.collection.id, connection.key),
      from: resolveNodeRef(nodeIdByRef, connection.from, context, "from"),
      to: resolveNodeRef(nodeIdByRef, connection.to, context, "to"),
      type: connection.type,
      explanation: connection.explanation,
      evidenceSourceKeys: [...connection.evidenceSourceRefs],
      provenance: "agent_curated",
      crossBook: true,
    });
  }

  // 排序只影响产物字节稳定性，不影响语义
  return edges.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}
```

- [ ] **Step 6: 刷新 Gate 1 记录的指纹**

改 harvard 的 Book Map 会改变 `curationFingerprint`，`gate-1-negotiation-demo.md` 记录的
`sha256:4134…` 随之失效。重跑 evaluator 确认仍然通过，然后更新报告里的指纹值。

```bash
npm run curate -w @bkg/compiler -- gate-1 --route negotiation-strategy--a13f2c
```

Expected: 仍然 `passed: true`，4 条跨书关系全部通过；只有 `curationFingerprint` 变化。

报告里同时补一句说明：本次指纹变化来自 Schema 修复（书内关系依据显式化），不是策展语义
变更，未消耗 Gate 1 的三轮策展额度。

- [ ] **Step 7: 运行确认通过**

Run: `npm test`
Expected: 全部通过，Schema 侧新增 3 tests、Compiler 侧新增 4 tests。

- [ ] **Step 8: 提交**

```bash
git add packages/schema/src packages/compiler/src fixtures/ui/minimal \
        curation/books/harvard/book-map.yaml docs/product/gate-1-negotiation-demo.md
git commit -m "feat(compiler): compile book-internal relations with declared evidence"
```

---
## Task 3：节点与边引用的作用域校验

Task 2 的 `resolveNodeRef` 与 `assertCrossBookEvidenceCoversBothEnds` 在本 Task 落地。
不用非空断言：`nodeIdByRef.get(ref)!` 断言错了会静默产出 `from: undefined`，然后被
`knowledgeEdgeSchema.parse` 在写盘前拦下——但错误信息会指向 Schema，而不是指向那条引用错的
关系。悬空引用必须在解析引用的地方就报错，并说出是哪条关系的哪一端。

`assertConnectionsResolve` 已覆盖 `connections.yaml`，但**没有**覆盖 `book-map.yaml` 的
`relations`（`bookMapSchema` 校验的是书内 key 存在性，不是编译期的 ref 解析）。

**Files:**
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("names the dangling endpoint instead of failing later inside the schema", () => {
    expect(() => buildDistData(inputWithDanglingRelationEndpoint())).toThrow(
      /书内关系 fixture-alpha\/suspend-before-confirm 的 to 端/,
    );
  });

  it("rejects a node sourceKey that no source span will exist for", () => {
    /** sourceKeys 悬空 → Drawer 点开来源是空的，但编译不报错。 */
    expect(() => buildDistData(inputWithDanglingSourceRef())).toThrow(/sourceKeys/);
  });

  it("rejects cross-book evidence that does not include both endpoint books", () => {
    /** Gate 1 的核心约束之一。Gate 1 是一次性开发门禁，策展改动后重新编译时没有它兜底。 */
    expect(() => buildDistData(inputWithOneSidedEvidence())).toThrow(/两端/);
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，前两条抛的是 Zod 错误，第三条不抛。

- [ ] **Step 3: 实现**

```ts
function resolveNodeRef(
  nodeIdByRef: ReadonlyMap<string, string>,
  ref: string,
  context: string,
  endpoint: "from" | "to",
): string {
  const id = nodeIdByRef.get(ref);
  if (!id) {
    throw new Error(`${context} 的 ${endpoint} 端引用的节点不存在：${ref}`);
  }
  return id;
}

/** 每个节点的 sourceKeys 都必须有一条实际生成的 SourceSpan。 */
function assertNodeSourceKeysResolve(
  nodes: readonly KnowledgeNode[],
  sources: readonly SourceSpan[],
): void {
  const known = new Set(sources.map((span) => span.key));
  for (const node of nodes) {
    for (const key of node.sourceKeys) {
      if (!known.has(key)) {
        throw new Error(`节点 ${node.id}（${node.title}）的 sourceKeys 指向不存在的来源：${key}`);
      }
    }
  }
}

/**
 * 跨书关系的证据必须同时来自两端书籍。
 * Gate 1 检过一次，但它是一次性开发门禁；策展改动后重新编译时没有它兜底。
 */
function assertCrossBookEvidenceCoversBothEnds(connection: {
  key: string;
  from: string;
  to: string;
  evidenceSourceRefs: readonly string[];
}): void {
  const books = new Set(connection.evidenceSourceRefs.map(bookKeyOfRef));
  for (const endpoint of [connection.from, connection.to]) {
    if (!books.has(bookKeyOfRef(endpoint))) {
      throw new Error(
        `跨书关系 ${connection.key} 的证据没有覆盖两端书籍：缺少 ${bookKeyOfRef(endpoint)}`,
      );
    }
  }
}
```

`buildDistData` 在 `nodes` 与 `sources` 都生成后调用 `assertNodeSourceKeysResolve`。
书内关系的 `evidenceSourceRefs` 已由 `bookMapSchema` 保证指向存在的 label，编译期不必重查。

- [ ] **Step 4: 运行确认通过**

Run: `npm test`
Expected: 全部通过，新增 3 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src
git commit -m "feat(compiler): report dangling knowledge references at the reference site"
```

---
## Task 4：单书运行时数据 `dist/data/books/<bookKey>.json`

规格 §6.3：单书页读 `dist/data/books/<bookKey>.json`，内容由 Compiler 从 `book-map.yaml`
与 Parser 的 `chapters.json` 生成，UI 运行时不重新抽取或总结。

**Files:**
- Create: `packages/schema/src/book-runtime.ts`
- Create: `packages/schema/src/book-runtime.test.ts`
- Create: `packages/compiler/src/emit-book-runtime.ts`
- Create: `packages/compiler/src/emit-book-runtime.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/cli.ts`

- [ ] **Step 1: 写 Schema 失败测试**

`packages/schema/src/book-runtime.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { bookRuntimeSchema } from "./book-runtime.js";

const bookRuntime = {
  schemaVersion: 1,
  key: "advantage",
  displayIndex: 1,
  title: "优势谈判",
  author: "罗杰·道森",
  language: "zh-CN",
  focusSummary: "以开局、中局、终局三阶段拆解谈判策略。",
  colorToken: "book-1",
  localSourceFingerprint: "lsrc_7f21a9",
  outline: [{ chapterKey: "ch01", title: "第1节 狮子大开口", order: 1 }],
  themes: [{ key: "opening-moves", title: "开局定价策略", nodeIds: ["kn_aaaaaa"] }],
  nodeIds: ["kn_aaaaaa"],
  internalEdgeIds: [],
};

describe("bookRuntimeSchema", () => {
  it("accepts a compiled single-book document", () => {
    expect(bookRuntimeSchema.parse(bookRuntime)).toBeTruthy();
  });

  it("requires every theme node to be one of the book's own nodes", () => {
    const bad = { ...bookRuntime, themes: [{ ...bookRuntime.themes[0]!, nodeIds: ["kn_zzzzzz"] }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects paragraph text — the single-book page never carries body copy", () => {
    const bad = { ...bookRuntime, outline: [{ ...bookRuntime.outline[0]!, text: "正文" }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("keeps the local source fingerprint shape so pairing cannot silently pass", () => {
    const bad = { ...bookRuntime, localSourceFingerprint: "" };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/schema`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 `book-runtime.ts`**

```ts
import { z } from "zod";
import { chapterKeySchema, semanticKeySchema } from "./primitives.js";
import { colorTokenSchema } from "./runtime.js";

/**
 * 章节目录条目。只有导航字段——**没有** paragraphs、没有 anchorIds、没有正文。
 * `.strict()` 是这条边界的执行者：任何人想把正文塞进单书页都会在这里失败。
 * 目录标题属于导航元数据，不计入 portableExcerptPolicy 引文预算（见计划开头的说明）。
 */
const outlineEntrySchema = z
  .object({
    chapterKey: chapterKeySchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
  })
  .strict();

const runtimeThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const bookRuntimeSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    key: z.string().min(1),
    displayIndex: z.number().int().positive().max(6),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    focusSummary: z.string().min(1),
    colorToken: colorTokenSchema,
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
    outline: z.array(outlineEntrySchema).min(1),
    themes: z.array(runtimeThemeSchema).default([]),
    nodeIds: z.array(z.string().min(1)).min(1),
    internalEdgeIds: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .superRefine((book, ctx) => {
    const own = new Set(book.nodeIds);
    for (const theme of book.themes) {
      for (const nodeId of theme.nodeIds) {
        if (!own.has(nodeId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `主题 ${theme.key} 引用了不属于本书的节点：${nodeId}`,
            path: ["themes"],
          });
        }
      }
    }
    const orders = book.outline.map((entry) => entry.order);
    if (new Set(orders).size !== orders.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "outline 的 order 不得重复",
        path: ["outline"],
      });
    }
  });

export type BookRuntime = z.infer<typeof bookRuntimeSchema>;
```

- [ ] **Step 4: 写 Compiler 失败测试**

`packages/compiler/src/emit-book-runtime.test.ts`：

```ts
  it("carries the curated focus summary and the parser outline together", async () => {
    const [book] = buildBookRuntimes(input, data);
    expect(book.focusSummary).toBe(input.books[0]!.bookMap.focus_summary);
    expect(book.outline.map((entry) => entry.chapterKey)).toEqual(
      input.books[0]!.chapters.chapters.map((chapter) => chapter.chapterKey),
    );
  });

  it("maps every curated theme onto compiled node ids", async () => {
    const [book] = buildBookRuntimes(input, data);
    const themed = book.themes.flatMap((theme) => theme.nodeIds);
    // book-map.yaml 已保证每个活跃 item 恰好属于一个主题，编译后必须保持这条不变量
    expect(themed.slice().sort()).toEqual(book.nodeIds.slice().sort());
  });

  it("lists only this book's internal edges", async () => {
    const runtimes = buildBookRuntimes(input, data);
    const all = runtimes.flatMap((book) => book.internalEdgeIds);
    expect(new Set(all).size).toBe(all.length);
    for (const edge of data.edges.filter((candidate) => candidate.crossBook)) {
      expect(all).not.toContain(edge.id);
    }
  });

  it("reuses the same local source fingerprint the collection book card carries", async () => {
    const [runtime] = buildBookRuntimes(input, data);
    expect(runtime.localSourceFingerprint).toBe(data.books[0]!.localSourceFingerprint);
  });
```

- [ ] **Step 5: 实现 `emit-book-runtime.ts` 并接入 `cli.ts`**

写入 `dist/data/books/<bookKey>.json`，写盘前过 `bookRuntimeSchema.parse`。

- [ ] **Step 6: 运行确认通过**

Run: `npm test`
Expected: 全部通过，Schema 侧 4 tests、Compiler 侧 4 tests。

- [ ] **Step 7: 提交**

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): emit single-book runtime data from curation and parser outline"
```

---

## Task 5：Collection 概览数据 `views/overview.json`

**Files:**
- Create: `packages/schema/src/collection-overview.ts`
- Create: `packages/schema/src/collection-overview.test.ts`
- Create: `packages/compiler/src/emit-overview.ts`
- Create: `packages/compiler/src/emit-overview.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/cli.ts`

- [ ] **Step 1: 写失败测试**

```ts
describe("collectionOverviewSchema", () => {
  it("accepts theme coverage and connection summaries", () => {
    expect(collectionOverviewSchema.parse(overview)).toBeTruthy();
  });

  it("has no recommendation field — ordering is a D2 concern", () => {
    /** 决定三：现在写一个必然被 D2 推翻的字段，只会让 E1 先写一遍分支再删掉。 */
    const bad = { ...overview, recommendedConnectionKeys: ["x"] };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });

  it("requires coverage counts to be consistent with the node id list", () => {
    const bad = {
      ...overview,
      themeCoverage: [{ ...overview.themeCoverage[0]!, nodeCount: 99 }],
    };
    expect(collectionOverviewSchema.safeParse(bad).success).toBe(false);
  });
});
```

`packages/compiler/src/emit-overview.test.ts`：

```ts
  it("orders connection summaries by connection key, not by perceived value", async () => {
    const overview = buildOverview(input, data);
    const keys = overview.connections.map((summary) => summary.connectionKey);
    expect(keys).toEqual(keys.slice().sort());
  });

  it("aggregates participating books and endpoint node ids from edges.json", async () => {
    const overview = buildOverview(input, data);
    for (const summary of overview.connections) {
      expect(summary.bookKeys).toHaveLength(2);
      expect(summary.bookKeys).toEqual(summary.bookKeys.slice().sort());
      expect(summary.nodeIds).toHaveLength(2);
    }
  });

  it("counts theme coverage across every book in the collection", async () => {
    const overview = buildOverview(input, data);
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.length);
  });

  it("reports an explicit empty state instead of omitting the field", async () => {
    /** 规格 §6.2：多书 Collection 没有可靠关联时显示"暂无关联"。
        缺字段和空数组在 UI 里是两回事——前者是 bug，后者是状态。 */
    const overview = buildOverview(inputWithoutConnections, dataWithoutCrossBookEdges);
    expect(overview.connections).toEqual([]);
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现**

```ts
/**
 * Collection 概览数据。
 *
 * 不含"推荐"排序：规格 §6.2 的推荐连接卡来自 `views/overview.yaml`，而 P0-C 未生成它。
 * `connections` 按 connectionKey 字典序——确定性、零判断。E1 的"最多 3 条"是渲染上限，
 * 不代表推荐。语义排序在 D2 编译 `views/overview.yaml` 时接入。
 */
export const collectionOverviewSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    routeKey: routeKeySchema,
    themeCoverage: z.array(
      z
        .object({
          bookKey: z.string().min(1),
          key: semanticKeySchema,
          title: z.string().min(1),
          nodeCount: z.number().int().positive(),
          nodeIds: z.array(z.string().min(1)).min(1),
        })
        .strict()
        .refine((theme) => theme.nodeCount === theme.nodeIds.length, {
          message: "nodeCount 必须等于 nodeIds 的长度",
        }),
    ),
    connections: z.array(
      z
        .object({
          connectionKey: semanticKeySchema,
          edgeId: z.string().min(1),
          type: knowledgeEdgeTypeSchema,
          explanation: z.string().min(1),
          bookKeys: z.array(z.string().min(1)).length(2),
          nodeIds: z.array(z.string().min(1)).length(2),
        })
        .strict(),
    ),
  })
  .strict();
```

写入 `dist/data/collections/<routeKey>/views/overview.json`。

- [ ] **Step 4: 运行确认通过**

Run: `npm test`
Expected: 全部通过，Schema 侧 3 tests、Compiler 侧 4 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): emit collection overview data without inventing recommendations"
```

---

## Task 6：`dist/data/index.json`

`distIndexSchema` 已在 P0-A 定义，含 `presentationCount`。D1 不编译 Canvas 预设，所以该值
恒为 `0`，**并且必须有一条测试说明这是阶段性事实而不是漏算**——否则 D2 接手时无从判断 0
是不是 bug。

同时给 `distIndexSchema` 的条目补 `collectionId`（UUIDv7）：Task 12 的 `resolve --collection`
收的是不可变 Collection UUID，而产物路径用 `routeKey`，映射必须由 `index.json` 提供。

**Files:**
- Create: `packages/compiler/src/emit-dist-index.ts`
- Create: `packages/compiler/src/emit-dist-index.test.ts`
- Modify: `packages/compiler/src/cli.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("counts books and cross-book edges from compiled data", async () => {
    const index = buildDistIndex([{ input, data }]);
    expect(index.collections[0]!.bookCount).toBe(2);
    expect(index.collections[0]!.crossBookEdgeCount).toBe(
      data.edges.filter((edge) => edge.crossBook).length,
    );
  });

  it("reports zero presentations in D1 because presets are compiled in D2", async () => {
    /** 这条断言是阶段边界的书面记录：D2 接手时把它改成非零，而不是怀疑 D1 漏算。 */
    const index = buildDistIndex([{ input, data }]);
    expect(index.collections[0]!.presentationCount).toBe(0);
  });

  it("reports hasSkill=false until D3 generates the skill", async () => {
    const index = buildDistIndex([{ input, data }]);
    expect(index.collections[0]!.hasSkill).toBe(false);
  });

  it("carries the collection id so `resolve --collection <uuid>` can find the route", async () => {
    /** resolve 的公开合同收 UUID（规格 §14），产物路径用 routeKey。
        映射必须在 index.json 里，否则 CLI 只能猜。 */
    const index = buildDistIndex([{ input, data }]);
    expect(index.collections[0]!.collectionId).toBe(input.collection.id);
  });

  it("orders collections by route key so the index is byte-stable", async () => {
    const index = buildDistIndex([{ input: beta, data: dataBeta }, { input, data }]);
    const keys = index.collections.map((entry) => entry.routeKey);
    expect(keys).toEqual(keys.slice().sort());
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

Run: `npm test`
Expected: 全部通过，新增 5 tests（含 Schema 的 `collectionId`）。

```bash
git add packages/schema/src packages/compiler/src
git commit -m "feat(compiler): emit the dist data index with collection ids"
```

---

## Task 7：local-sources 接正式书籍与逐书指纹配对

`buildLocalSources` 的指纹计算已经正确。真正的缺口在**配对**：`buildDistData` 现在写

```ts
localSourceFingerprint: options.localSourceFingerprints?.[book.manifest.bookKey] ?? "lsrc_000000000000"
```

这个兜底默认值会让配对**静默成功**——`dist` 侧写 `lsrc_000000000000`，`local-sources` 侧
写真实指纹，两边不等，来源浏览器于是永久降级；而如果哪天两边都取到兜底值，配对又会假通过。
兜底值在这里没有任何正确语义，必须删掉。

**Files:**
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/emit-local-sources.test.ts`
- Modify: `packages/compiler/src/cli.test.ts`
- Modify: `packages/compiler/src/load-fixture.test.ts`
- Modify: `packages/compiler/src/emit-dist-skills.test.ts`

删掉兜底值后，**每一个** `buildDistData()` 调用点都必须传 `localSourceFingerprints`。
现有调用点不止上面这几个文件里的显式列表——开工前先跑一次确认，不要凭计划里的清单：

```bash
grep -rn "buildDistData(" packages/compiler/src
```

- [ ] **Step 1: 写失败测试**

```ts
  it("refuses to compile a book with no local source fingerprint", () => {
    /** 兜底成 lsrc_000000000000 会让 dist 与 local-sources 永久对不上，
        而两边都取到兜底时配对又会假通过。缺指纹是编译错误，不是默认值。 */
    expect(() => buildDistData(input, { localSourceFingerprints: {} })).toThrow(
      /localSourceFingerprint/,
    );
  });
```

`packages/compiler/src/cli.test.ts`：

```ts
  it("writes the same fingerprint into dist and local-sources for every book", async () => {
    await compile({ outRoot: staging });
    const rootIndex = JSON.parse(
      await readFile(join(staging, LOCAL_SOURCES_DIR, "index.json"), "utf8"),
    );
    for (const entry of rootIndex.books) {
      const local = JSON.parse(
        await readFile(join(staging, LOCAL_SOURCES_DIR, entry.path), "utf8"),
      );
      const runtime = JSON.parse(
        await readFile(join(staging, DIST_DATA_DIR, "books", `${entry.bookKey}.json`), "utf8"),
      );
      expect(runtime.localSourceFingerprint).toBe(local.localSourceFingerprint);
      expect(runtime.localSourceFingerprint).not.toBe("lsrc_000000000000");
    }
  });

  it("keeps local-sources out of dist so `deploy dist/` needs no exclusion rules", async () => {
    await compile({ outRoot: staging });
    const inside = await readdir(join(staging, DIST_DIR), { recursive: true });
    expect(inside.some((name) => String(name).includes("local-sources"))).toBe(false);
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，第一条不抛错。

- [ ] **Step 3: 实现**

```ts
    const localSourceFingerprint = options.localSourceFingerprints?.[book.manifest.bookKey];
    if (!localSourceFingerprint) {
      throw new Error(
        `${book.manifest.bookKey}：缺少 localSourceFingerprint。` +
          `逐书版本配对（规格 §8.7）不接受默认值——兜底值会让 dist 与 local-sources 永久对不上。`,
      );
    }
```

- [ ] **Step 4–5: 运行、提交**

Run: `npm test`
Expected: 全部通过，新增 3 tests。

```bash
git add packages/compiler/src
git commit -m "fix(compiler): require a real local source fingerprint for every book"
```

---

## Task 8：摘录预算在 D1 就必须阻断编译

规格 §8.2 的每书预算是 `min(2% 正文 graphemes, 20000)`。真实数据下的余量：

| 书 | 正文规模（Gate 0 实测） | 2% 预算 | 24 条 source label 的最坏情况 |
|---|---|---|---|
| advantage | ~198,000 | ~3,960 | 13 × 150 = 1,950 |
| harvard | ~132,000 | ~2,640 | 11 × 150 = 1,650 |

余量充足，但**不要把这些数字写成断言**——正文规模会随 Parser 改动浮动，硬编码会让一次
无害的解析改进变成红测。断言的是关系，不是数值。

**预算超限必须让 D1 的编译失败，不是记一笔留给 D3。** D1 已经产出可携带的 `dist/data`，
`sources.json` 里就是限长引文；此时"只报告不阻断"意味着一份超预算的可发布产物已经躺在盘上
了。引文预算是版权风险护栏（见 `copyright-and-source-boundaries.md`），护栏要在产物出现的
那一刻生效。

D3 补的是 `dist/data` 与 Skill 出口**合起来**的联合预算、跨出口 canonical quote 一致性和
分级安全扫描——那些检查需要 Skill 产物才谈得上，与本 Task 不重复。

**Files:**
- Create: `packages/compiler/src/excerpt-budget.ts`
- Create: `packages/compiler/src/excerpt-budget.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("keeps every book inside its portable excerpt budget", () => {
    expect(() => assertExcerptBudget(data.excerptRegistry)).not.toThrow();
  });

  it("fails the compile when a book exceeds its per-book budget", () => {
    /** D1 已经产出可携带的 dist/data；超预算的产物不能先落盘再等 D3 发现。 */
    const overrun = {
      ...data.excerptRegistry,
      books: [{ ...data.excerptRegistry.books[0]!, maxPortableGraphemes: 1 }],
    };
    expect(() => assertExcerptBudget(overrun)).toThrow(/超出每书可携带引文预算/);
  });

  it("names the book and both numbers so the failure is actionable", () => {
    const overrun = {
      ...data.excerptRegistry,
      books: [{ ...data.excerptRegistry.books[0]!, maxPortableGraphemes: 1 }],
    };
    try {
      assertExcerptBudget(overrun);
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain(data.excerptRegistry.books[0]!.bookKey);
      expect(String(error)).toMatch(/\d+ *\/ *1/);
    }
  });

  it("caps every single quote at the policy limit", () => {
    for (const span of data.sources) {
      expect(countGraphemes(span.quote)).toBeLessThanOrEqual(
        DEFAULT_PORTABLE_EXCERPT_POLICY.sourceSpanQuoteMaxGraphemes,
      );
    }
  });

  it("rejects a single quote over the limit instead of trusting the truncator", () => {
    /** truncateToGraphemeBudget 现在是对的；这条测试保证它将来改坏时编译会失败，
        而不是把超长引文写进 dist。 */
    const bad = { ...data, sources: [{ ...data.sources[0]!, quote: "字".repeat(400) }] };
    expect(() => assertQuoteLimits(bad.sources, DEFAULT_PORTABLE_EXCERPT_POLICY)).toThrow();
  });

  it("counts a shared excerpt once even when several labels resolve to it", () => {
    /** 去重按 (bookKey, anchorIds, normalizedTextHash)。同一段被两个 label 引用时
        预算只应扣一次，否则余量会被虚假消耗。 */
    const entries = data.excerptRegistry.books.flatMap((book) => book.entries);
    for (const entry of entries.filter((candidate) => candidate.sourceKeys.length > 1)) {
      expect(entry.sourceKeys).toEqual(entry.sourceKeys.slice().sort());
    }
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现并在 `buildDistData` 末尾调用**

`assertExcerptBudget` 与 `assertQuoteLimits` 都抛错。错误信息要带 bookKey、实际用量和上限
三项——只说"超预算"无法定位是哪本书的哪条引文。

- [ ] **Step 4: 运行确认通过**

Run: `npm test`
Expected: 全部通过，新增 6 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src
git commit -m "feat(compiler): fail the compile when a book exceeds its excerpt budget"
```

---
## Task 9：三层分区边界校验

规格 §8.7 写死三条边界。P0-A 只在 `paths.ts` 上做了字符串断言，没有在**产物**上验证。

**Files:**
- Create: `packages/compiler/src/assert-partitions.ts`
- Create: `packages/compiler/src/assert-partitions.test.ts`
- Modify: `packages/compiler/src/cli.ts`

- [ ] **Step 1: 写失败测试**

```ts
  it("keeps full paragraph text out of dist", async () => {
    await compile({ outRoot: staging });
    // local-sources 的每个段落正文都不得整段出现在 dist 的任何文件里
    const distText = await readAllText(join(staging, DIST_DIR));
    const shards = await readLocalSourceShards(join(staging, LOCAL_SOURCES_DIR));
    const longParagraphs = shards
      .flatMap((shard) => shard.paragraphs)
      .filter((paragraph) => countGraphemes(paragraph.text) > 150);
    expect(longParagraphs.length).toBeGreaterThan(0); // 样本必须非空，否则这条测试什么都没测
    for (const paragraph of longParagraphs) {
      expect(distText).not.toContain(paragraph.text);
    }
  });

  it("never references compiled/, curation/ or data/ from inside dist", async () => {
    await compile({ outRoot: staging });
    const distText = await readAllText(join(staging, DIST_DIR));
    for (const forbidden of ["compiled/", "curation/", "data/books/", "local-sources/"]) {
      expect(distText).not.toContain(forbidden);
    }
  });

  it("writes nothing outside the three managed roots", async () => {
    await compile({ outRoot: staging });
    const roots = await readdir(staging);
    expect(roots.slice().sort()).toEqual(["dist", "identity-next", "local-sources"]);
  });

  it("leaves curation untouched", async () => {
    /** curation/ 是策展真源，编译器只读。Task 10 的 identity 候选写 identity-next/。 */
    const before = await snapshotTree(join(workspace, "curation"));
    await compile({ outRoot: workspace });
    expect(await snapshotTree(join(workspace, "curation"))).toEqual(before);
  });
```

第一条测试里的 `expect(longParagraphs.length).toBeGreaterThan(0)` 不是多余的：如果样本
为空，后面的循环一次都不执行，测试会以"通过"的形式什么都没验证。

第二条对 `local-sources/` 的检查需要注意：`skillBrowsePath` 写的是 `dist/skills/...`，
不含 `local-sources`；但 `excerptRegistry.usedBy` 里有 `dist/...` 路径，属于合法自指。

- [ ] **Step 2–4: 实现、运行、提交**

Run: `npm test`
Expected: 全部通过，新增 3 tests。

```bash
git add packages/compiler/src
git commit -m "test(compiler): verify the three-tier artifact partition on real outputs"
```

---

## Task 10：两份 identity ledger 候选

**Files:**
- Create: `packages/compiler/src/identity-ledger.ts`
- Create: `packages/compiler/src/identity-ledger.test.ts`
- Modify: `packages/compiler/src/paths.ts`（新增 `IDENTITY_NEXT_DIR = "identity-next"`）
- Modify: `packages/compiler/src/write-outputs.ts`（`MANAGED_ROOTS` 加 `identity-next`）
- Modify: `packages/compiler/src/write-outputs.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `.gitignore`

产物路径（决定四）：

```text
<staging>/identity-next/books/<bookKey>/identity.lock.next.json        书级
<staging>/identity-next/collections/<routeKey>/identity.lock.next.json Collection 级
```

**不进 `dist/data`**——那是可携带运行时数据，前端不需要账本。

> **绝对不要**把 `curation` 加进 `MANAGED_ROOTS`。`writeAll` 对每个 managed root 执行
> `rm(published, { recursive: true, force: true })` 再 `rename` 整棵树——加进去会**删掉真实的
> `curation/`**：两本书的 Book Map、anchor lock、collection.yaml、connections.yaml 都在里面，
> 全部是版本控制中的策展真源。`identity-next/` 是自己的根，下面没有任何不可重建的东西。

作用域划分（规格 §7.2）：

| 账本 | `items` | `relations` | `sources` | `presentations` |
|---|---|---|---|---|
| 书级 | 该书 Book Map 的 item key | 该书的书内 relation key | 该书的 source label | 空（D1 无预设） |
| Collection 级 | 综合 item key（D1 暂无） | 跨书 connection key | 空 | 空（D2 填） |

- [ ] **Step 1: 写失败测试**

```ts
describe("identity ledger candidates", () => {
  it("keeps one ledger per book and one for the collection", () => {
    const candidates = buildIdentityCandidates(input, data, {});
    expect(Object.keys(candidates.books).sort()).toEqual(
      input.books.map((book) => book.manifest.bookKey).sort(),
    );
    expect(candidates.collection).toBeTruthy();
  });

  it("never merges two books into one ledger", () => {
    /** items 的 key 是书内局部 key；两本书出现同名 key 完全合法。
        合成一份账本会让它们互相覆盖，而覆盖的后果是运行时 id 指向别的知识项。 */
    const candidates = buildIdentityCandidates(inputWithSharedItemKey, data, {});
    for (const bookKey of Object.keys(candidates.books)) {
      expect(Object.keys(candidates.books[bookKey]!.publishedKeys.items)).toContain("shared-key");
    }
  });

  it("puts book-internal relations in the book ledger and cross-book ones in the collection ledger", () => {
    const candidates = buildIdentityCandidates(input, data, {});
    expect(Object.keys(candidates.books["fixture-alpha"]!.publishedKeys.relations)).toEqual([
      "suspend-before-confirm",
    ]);
    const crossKeys = input.connections.connections.map((connection) => connection.key).sort();
    expect(Object.keys(candidates.collection.publishedKeys.relations).sort()).toEqual(crossKeys);
  });

  it("satisfies the identity lock schema on every ledger", () => {
    const candidates = buildIdentityCandidates(input, data, {});
    for (const ledger of [...Object.values(candidates.books), candidates.collection]) {
      expect(identityLockSchema.parse(ledger)).toBeTruthy();
    }
  });

  it("preserves the first published hash for keys already in the authoritative ledger", () => {
    /** 账本的全部意义：运行时 id 一旦发布就不能因为重新编译而漂移。 */
    const pinned = "sha256:" + "9".repeat(64);
    const previous = {
      books: {
        "fixture-alpha": ledgerWith({ items: { "suspend-core-dispute": active(pinned) } }),
      },
      collection: emptyLedger(),
    };
    const next = buildIdentityCandidates(input, data, previous);
    expect(
      next.books["fixture-alpha"]!.publishedKeys.items["suspend-core-dispute"]!
        .firstPublishedManifestHash,
    ).toBe(pinned);
  });

  it("auto-retires a key that vanished from the current YAML", () => {
    /** 规格 §7.2：即使 Agent 忘了写 retiredKeys。只处理 retiredKeys 等于信任 Agent
        记得声明删除，而 §14 要求账本能检测遗漏的删除。 */
    const previous = {
      books: { "fixture-alpha": ledgerWith({ items: { "long-gone": active() } }) },
      collection: emptyLedger(),
    };
    const next = buildIdentityCandidates(input, data, previous);
    expect(next.books["fixture-alpha"]!.publishedKeys.items["long-gone"]!.status).toBe("retired");
  });

  it("retires a declared retiredKey instead of deleting it", () => {
    /** 删掉等于让这个 key 重新变成可用，下一次策展可能把它分配给别的知识项。 */
    const candidates = buildIdentityCandidates(inputWithRetiredItem, data, {});
    const items = candidates.books["fixture-alpha"]!.publishedKeys.items;
    expect(items["retired-item"]!.status).toBe("retired");
  });

  it("fails the compile when a retired key reappears", () => {
    /** 规格 §7.2：V1 不允许一个退休 key 静默指向新概念。 */
    const previous = {
      books: {
        "fixture-alpha": ledgerWith({ items: { "suspend-core-dispute": retired() } }),
      },
      collection: emptyLedger(),
    };
    expect(() => buildIdentityCandidates(input, data, previous)).toThrow(/退休/);
  });

  it("writes .next files under identity-next, never into dist/data", async () => {
    await compile({ outRoot: staging });
    await expect(
      stat(join(staging, IDENTITY_NEXT_DIR, "books/fixture-alpha/identity.lock.next.json")),
    ).resolves.toBeTruthy();
    const distFiles = (await readdir(join(staging, DIST_DIR), { recursive: true })).map(String);
    expect(distFiles.some((name) => name.includes("identity"))).toBe(false);
  });

  it("never writes an authoritative identity.lock.json", async () => {
    await compile({ outRoot: staging });
    const all = (await readdir(staging, { recursive: true })).map(String);
    expect(all.filter((name) => name.endsWith("identity.lock.json"))).toEqual([]);
  });

  it("is byte-identical across repeated compiles", () => {
    const once = canonicalJsonFile(buildIdentityCandidates(input, data, {}));
    expect(canonicalJsonFile(buildIdentityCandidates(input, data, {}))).toBe(once);
  });
});
```

追加到 `packages/compiler/src/write-outputs.test.ts` —— 这条护栏比它看起来重要：

```ts
  it("never manages the curation root", () => {
    /** writeAll 对每个 managed root 先 rm -rf 再 rename 整棵树。
        把 curation 加进去会删掉两本书的 Book Map 与 anchor lock。 */
    expect(MANAGED_ROOTS).not.toContain("curation");
    expect(MANAGED_ROOTS).not.toContain("compiled");
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npm test -w @bkg/compiler`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 `identity-ledger.ts`**

```ts
/**
 * identity ledger 候选。
 *
 * 逐书一份 + Collection 一份（规格 §7.2）。合成一份会让两本书的同名局部 key 互相覆盖。
 * `.next` 只进 staging，权威账本由 D3 在全部检查通过后原子替换——D1、D2、D3 任一失败都
 * 不得让账本前进。
 */
export type IdentityCandidates = {
  readonly books: Readonly<Record<string, IdentityLock>>;
  readonly collection: IdentityLock;
};

type Authoritative = {
  readonly books?: Readonly<Record<string, IdentityLock>>;
  readonly collection?: IdentityLock;
};

/**
 * 一个作用域的 key 账本。
 *
 * 四种情形（规格 §7.2）：
 *   当前有 + 账本无      → active，本次为首发
 *   当前有 + 账本有 active → active，保留原首发 hash
 *   当前有 + 账本有 retired → **编译失败**，退休 key 不得静默指向新概念
 *   当前无 + 账本有      → 自动 retired，即使 Agent 忘了写 retiredKeys
 */
function buildScope(
  scopeName: string,
  currentKeys: readonly string[],
  declaredRetired: readonly string[],
  previous: IdentityLock["publishedKeys"][keyof IdentityLock["publishedKeys"]] | undefined,
  manifestHash: string,
) {
  const current = new Set(currentKeys);
  const entries: Record<string, { status: "active" | "retired"; firstPublishedManifestHash: string }> = {};

  for (const key of [...current].sort()) {
    const before = previous?.[key];
    if (before?.status === "retired") {
      throw new Error(
        `${scopeName} 中已退休的 key 重新出现：${key}。` +
          `V1 不允许退休 key 静默指向新概念；请换一个 key 或显式恢复。`,
      );
    }
    entries[key] = {
      status: "active",
      firstPublishedManifestHash: before?.firstPublishedManifestHash ?? manifestHash,
    };
  }

  // 显式声明的删除 + 账本里有但当前 YAML 已消失的，一律退休而不是删除
  const vanished = Object.keys(previous ?? {}).filter((key) => !current.has(key));
  for (const key of [...new Set([...declaredRetired, ...vanished])].sort()) {
    if (current.has(key)) continue;
    entries[key] = {
      status: "retired",
      firstPublishedManifestHash: previous?.[key]?.firstPublishedManifestHash ?? manifestHash,
    };
  }
  return entries;
}
```

`manifestHash` 由 `curationFingerprint` 与 `publicationFingerprint` 共同派生，不含时间。

- [ ] **Step 4: 运行确认通过**

Run: `npm test`
Expected: 全部通过，新增 12 tests。

- [ ] **Step 5: 提交**

```bash
git add packages/compiler/src .gitignore
git commit -m "feat(compiler): compute per-book and collection identity ledger candidates"
```

---
## Task 11：staging 编译命令 `compile e1`

`build` 与 `update` 必须继续大声失败（P0-F 才接线）。D1 需要一个独立的内部命令，语义明确
是"编译到 staging 供本地 E1 开发读取，不是发布"。

`loadCuration()` 需要 `anchorResolverFingerprint`——它来自 Python 侧的 `resolver-fingerprint`
命令。`packages/compiler/src/curation/cli.ts` 已经有 `getAnchorResolverFingerprint` 这个
可注入依赖，直接复用，不要再实现一遍子进程调用。

**Files:**
- Create: `packages/compiler/src/compile/cli.ts`
- Create: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `packages/compiler/package.json`（新增 `"compile": "tsx src/compile/cli.ts"`）

- [ ] **Step 1: 写失败测试**

```ts
  it("compiles the formal route into a staging directory", async () => {
    const code = await main(["e1", "--route", ROUTE_KEY, "--staging", staging], deps);
    expect(code).toBe(0);
    await expect(stat(join(staging, DIST_DATA_DIR, "collections", ROUTE_KEY, "nodes.json")))
      .resolves.toBeTruthy();
  });

  it("passes the live resolver fingerprint into loadCuration", async () => {
    /** 缺了它 loadCuration 会拿 undefined 去比对 lock 的 anchorResolverFingerprint，
        于是每条来源都被判成"已过期"。 */
    const seen: string[] = [];
    await main(["e1", "--route", ROUTE_KEY, "--staging", staging], {
      ...deps,
      getAnchorResolverFingerprint: async () => {
        seen.push("called");
        return "resolver_abcdef012345";
      },
    });
    expect(seen).toEqual(["called"]);
  });

  it("fails when the lock was migrated under a different resolver fingerprint", async () => {
    const code = await main(["e1", "--route", ROUTE_KEY, "--staging", staging], {
      ...deps,
      getAnchorResolverFingerprint: async () => "resolver_000000000000",
    });
    expect(code).toBe(1);
  });

  it("refuses a synthetic fixture on the formal route without --allow-fixture", async () => {
    expect(await main(["e1", "--route", FIXTURE_ROUTE, "--staging", staging], deps)).toBe(1);
  });

  it("says clearly that staging is not a publish", async () => {
    const { stdout } = await run(["e1", "--route", ROUTE_KEY, "--staging", staging]);
    expect(stdout).toContain("staging");
    expect(stdout).not.toContain("published");
  });

  it("fails loudly when a source label is isolated, and names D3 as the owner", async () => {
    const code = await main(["e1", "--route", ISOLATED_ROUTE, "--staging", staging], deps);
    expect(code).toBe(1);
    expect(stderr).toContain("P0-D3");
  });

  it("still refuses build and update", async () => {
    expect(await main(["build"], deps)).toBe(1);
    expect(await main(["update"], deps)).toBe(1);
  });
```

- [ ] **Step 2–4: 实现、运行、提交**

命令串起 `getAnchorResolverFingerprint` → `loadCuration` → `curationToCompileInput` →
`buildLocalSources` → `buildDistData`（含预算阻断）→ `buildBookRuntimes` / `buildOverview` /
`buildDistIndex` / `buildIdentityCandidates` → `assertPartitions` → `writeAll`。

Run: `npm test`
Expected: 全部通过，新增 7 tests。

```bash
git add packages/compiler
git commit -m "feat(compiler): add a staging-only e1 compile command"
```

---
## Task 12：Python `resolve` 命令

规格 §13：`books-to-knowledge-graph resolve --collection <collectionId> --source ... --context ...`，
「**无法发现项目**或指纹不匹配时明确降级」。现有 CLI 的 `--collection` help 已经写明是
**不可变 Collection UUID**。

**Files:**
- Create: `parser/books_to_kg/resolve_local.py`
- Create: `parser/tests/test_resolve_local.py`
- Modify: `parser/books_to_kg/cli.py`

- [ ] **Step 1: 写失败测试**

```python
"""本地来源解析：三个规格状态名 + 结构错误与降级的分界（决定五）。"""

import json

import pytest

from books_to_kg.resolve_local import (
    LocalSourceError,
    LocalSourceStatus,
    find_project_root,
    resolve_local_source,
)

COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa"
ROUTE_KEY = "demo-route--a1b2c3"


def _workspace(tmp_path, *, fingerprint="lsrc_aaaaaaaaaaaa", dist_fingerprint=None):
    """搭一个最小 workspace：dist/data 一侧 + local-sources 一侧。"""
    dist = tmp_path / "dist" / "data"
    (dist / "collections" / ROUTE_KEY).mkdir(parents=True)
    (dist / "books").mkdir(parents=True)
    # index.json 提供 collectionId → routeKey 映射：CLI 收到的是 UUID
    (dist / "index.json").write_text(
        json.dumps(
            {"schemaVersion": 1, "collections": [{"collectionId": COLLECTION_ID, "routeKey": ROUTE_KEY}]}
        ),
        encoding="utf-8",
    )
    (dist / "books" / "advantage.json").write_text(
        json.dumps({"key": "advantage", "localSourceFingerprint": dist_fingerprint or fingerprint}),
        encoding="utf-8",
    )
    (dist / "collections" / ROUTE_KEY / "sources.json").write_text(
        json.dumps(
            [
                {
                    "key": "advantage/deadlock",
                    "bookKey": "advantage",
                    "chapterKey": "ch01",
                    "anchorIds": ["pa_aaa111"],
                }
            ]
        ),
        encoding="utf-8",
    )

    local = tmp_path / "local-sources" / "books" / "advantage"
    (local / "chapters").mkdir(parents=True)
    (local / "index.json").write_text(
        json.dumps(
            {
                "bookKey": "advantage",
                "localSourceFingerprint": fingerprint,
                "chapters": [{"chapterKey": "ch01", "title": "第一章", "path": "chapters/ch01.json"}],
            }
        ),
        encoding="utf-8",
    )
    (local / "chapters" / "ch01.json").write_text(
        json.dumps(
            {
                "bookKey": "advantage",
                "chapterKey": "ch01",
                "title": "第一章",
                "paragraphs": [
                    {"anchorId": "pa_aaa000", "order": 1, "text": "前一段。"},
                    {"anchorId": "pa_aaa111", "order": 2, "text": "目标段落正文。"},
                    {"anchorId": "pa_aaa222", "order": 3, "text": "后一段。"},
                ],
            }
        ),
        encoding="utf-8",
    )
    return tmp_path


def _resolve(root, **kwargs):
    return resolve_local_source(root, collection_id=COLLECTION_ID, source="advantage/deadlock", **kwargs)


def test_span_context_returns_only_the_anchored_paragraphs(tmp_path):
    result = _resolve(_workspace(tmp_path), context="span")
    assert result.status is LocalSourceStatus.READY
    assert result.paragraphs == ("目标段落正文。",)


def test_chapter_context_returns_the_whole_chapter(tmp_path):
    result = _resolve(_workspace(tmp_path), context="chapter")
    assert result.status is LocalSourceStatus.READY
    assert len(result.paragraphs) == 3
    assert result.chapter_title == "第一章"


def test_collection_is_resolved_by_uuid_not_route_key(tmp_path):
    """规格 §14 用的是 `--collection <collectionId>`；routeKey 是产物路径，不是身份。"""
    with pytest.raises(LocalSourceError, match="Collection"):
        resolve_local_source(
            _workspace(tmp_path), collection_id=ROUTE_KEY, source="advantage/deadlock", context="span"
        )


def test_missing_local_sources_is_unavailable(tmp_path):
    import shutil

    workspace = _workspace(tmp_path)
    shutil.rmtree(workspace / "local-sources")
    result = _resolve(workspace, context="span")
    assert result.status is LocalSourceStatus.UNAVAILABLE
    assert result.paragraphs == ()


def test_fingerprint_mismatch_never_falls_back_to_chapter_key(tmp_path):
    """规格 §6.7 明文禁止用 chapterKey 或段落序号兜底定位。

    指纹不匹配意味着本地正文已经是另一个版本；"尽力而为"会返回**错误的原文**，且看不出错。
    """
    result = _resolve(_workspace(tmp_path, dist_fingerprint="lsrc_bbbbbbbbbbbb"), context="span")
    assert result.status is LocalSourceStatus.MISMATCH
    assert result.paragraphs == ()


def test_missing_dist_data_is_a_structural_error_not_a_degradation(tmp_path):
    """决定五：dist/data 缺失不是"本地原文不可用"，是连解析目标都不存在。

    报成降级会让一次真正的编译 bug 表现为"换台机器就好了"。
    """
    import shutil

    workspace = _workspace(tmp_path)
    shutil.rmtree(workspace / "dist")
    with pytest.raises(LocalSourceError, match="dist/data"):
        _resolve(workspace, context="span")


def test_unknown_source_key_is_a_structural_error(tmp_path):
    with pytest.raises(LocalSourceError, match="不存在"):
        resolve_local_source(
            _workspace(tmp_path), collection_id=COLLECTION_ID, source="advantage/nope", context="span"
        )


def test_anchor_missing_from_the_matching_chapter_is_a_structural_error(tmp_path):
    """指纹相同却找不到 anchorId，说明产物内部不一致，必须报错而不是返回空。"""
    workspace = _workspace(tmp_path)
    shard = workspace / "local-sources" / "books" / "advantage" / "chapters" / "ch01.json"
    data = json.loads(shard.read_text(encoding="utf-8"))
    data["paragraphs"] = [p for p in data["paragraphs"] if p["anchorId"] != "pa_aaa111"]
    shard.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(LocalSourceError, match="pa_aaa111"):
        _resolve(workspace, context="span")


def test_project_root_is_discovered_by_walking_up(tmp_path):
    """规格 §13 的降级条件是"无法发现项目"，所以 CLI 必须自己向上找根，
    而不是要求调用方传 --workspace。"""
    workspace = _workspace(tmp_path)
    nested = workspace / "a" / "b" / "c"
    nested.mkdir(parents=True)
    assert find_project_root(nested) == workspace
    assert find_project_root(tmp_path.parent) is None


def test_each_status_has_its_own_exit_code(tmp_path, monkeypatch):
    from books_to_kg.cli import main

    workspace = _workspace(tmp_path)
    monkeypatch.chdir(workspace)
    args = ["resolve", "--collection", COLLECTION_ID, "--source", "advantage/deadlock"]
    assert main([*args, "--context", "span"]) == 0

    import shutil

    shutil.rmtree(workspace / "local-sources")
    assert main([*args, "--context", "span"]) == 3


def test_no_workspace_flag_is_exposed():
    """公开合同按规格是"发现项目"，不是"由调用方指定 workspace"。"""
    from books_to_kg.cli import build_parser

    resolve = next(
        action for action in build_parser()._subparsers._group_actions[0].choices.items()
        if action[0] == "resolve"
    )[1]
    assert "--workspace" not in resolve.format_help()
```

- [ ] **Step 2: 运行确认失败**

Run: `uv run --directory parser pytest tests/test_resolve_local.py -v`
Expected: FAIL，`ModuleNotFoundError: No module named 'books_to_kg.resolve_local'`。

- [ ] **Step 3: 实现 `resolve_local.py`**

要点：

- `LocalSourceStatus` 用规格 §6.10 的三个名字：`READY` / `UNAVAILABLE` / `MISMATCH`；
- `find_project_root(start)` 从 `start` 向上找（判据：`package.json` 的 `name` 为
  `books-to-knowledge-graph`），找不到返回 `None`；不能用 `dist/data/index.json`
  作为项目标记，否则项目存在但 dist 损坏时会被误报为环境降级；
- `LocalSourceError` 与降级严格分开：`dist/data` 缺失或损坏、`sourceKey` 不存在、
  指纹相同却缺 `anchorId` 都是结构错误；
- `collection_id` 先过 UUIDv7 校验，再经 `dist/data/index.json` 映射到 `routeKey`。
  这需要 `distIndexSchema` 的条目增加 `collectionId`——顺手在 Task 6 一并补上；
- `chapterKey` 拼路径前必须过 `^ch[0-9]{2,}$`，`bookKey` 过语义 key 校验：两者都会被拼进
  `local-sources/books/<bookKey>/chapters/<chapterKey>.json`（规格 §8.2 收窄注入面的理由
  就是这个）。
- 读取章节分片前校验 `localSourceFingerprint`、章节路径 containment、index 中的
  canonical SHA-256、分片 `bookKey/chapterKey`、段落 anchor 与 order；指纹相同但分片缺失或
  损坏属于结构错误，不得降级；
- `context=chapter` 也必须先确认目标 `anchorIds` 全部存在，不能因为返回整章而绕过来源定位。

- [ ] **Step 4: 接线 `cli.py`**

```python
_RESOLVE_EXIT_CODES = {
    LocalSourceStatus.READY: 0,
    LocalSourceStatus.UNAVAILABLE: 3,
    LocalSourceStatus.MISMATCH: 4,
}
```

`resolve` 从"未实现"列表移出；`build` / `update` 保持大声失败。结构错误走非零且**不同于**
降级码的路径（`LocalSourceError` → 2），这样调用方能区分"环境问题"与"产物问题"。

- [ ] **Step 5: 运行确认通过**

Run: `uv run --directory parser pytest -v`
Expected: 全部通过；Resolver 测试覆盖三态、结构错误、路径约束、分片完整性与 CLI 退出码。

- [ ] **Step 6: 提交**

```bash
git add parser/books_to_kg/resolve_local.py parser/books_to_kg/cli.py \
  parser/tests/test_cli.py parser/tests/test_resolve_local.py
git commit -m "feat(parser): resolve local sources by collection id with explicit degradation"
```

---
## Task 13：重建与重复编译确定性

Gate 2a 有两条确定性判据，必须分别测：

1. **重复编译**：同一份输入编译两次，产物逐字节一致；
2. **完全重建**：删除 `compiled/`、`dist/`、`local-sources/`，只留原书与 `curation/`，
   重新走 `analyze` + `compile e1`，产物与删除前一致。

第二条是真正有价值的那条——它证明 `compiled/` 确实可重建（规格 §10.1），而运行时 id、
限长摘录和逐书指纹都只依赖原书 + 策展，不依赖任何残留状态。

### `analyze` 必须逐本指定 `--book-key`

`derive_book_key()` 把文件名 slug 化，**中文文件名 slug 后为空**，于是回退到
`book-<hash8>`：

```python
    slug = re.sub(r"[^a-z0-9]+", "-", stem.lower()).strip("-")
    if slug:
        return slug
    digest = source_sha256.removeprefix("sha256:")
    return f"book-{digest[:8]}"
```

所以 `analyze "优势谈判.epub" "哈佛商学院谈判课.epub"` 产出的是两个 `book-xxxxxxxx`，
**永远匹配不上 `curation/books/advantage` 与 `curation/books/harvard`**，`loadCuration`
会直接报 "compiled/books/advantage 不存在"。

而 `--book-key` 按现有合同「只在单文件输入时可用」，因此必须**分两次运行**：

```bash
uv run --directory parser books-to-knowledge-graph analyze \
  "../data/books/优势谈判.epub" --book-key advantage --out ../compiled
uv run --directory parser books-to-knowledge-graph analyze \
  "../data/books/哈佛商学院谈判课.epub" --book-key harvard --out ../compiled
```

### 重建验证写成 pytest，不写成 shell 脚本

样书受版权保护、不在版本控制内，所以这项验证必须能在缺书时干净跳过。仓库里已经有完全
对应的先例——`parser/tests/test_gate0.py` 的 `pytestmark = pytest.mark.skipif(...)`。
沿用它比新增一个 shell 脚本好：跳过语义一致、跟 `uv run pytest` 一条命令跑完、
也不用在 bash / fish 之间选边。

**Files:**
- Create: `packages/compiler/src/compile/determinism.test.ts`
- Create: `parser/tests/test_rebuild_determinism.py`

- [ ] **Step 1: 写重复编译测试**

```ts
  it("produces byte-identical output on a second compile", async () => {
    await main(["e1", "--route", ROUTE_KEY, "--staging", first], deps);
    await main(["e1", "--route", ROUTE_KEY, "--staging", second], deps);
    const [a, b] = await Promise.all([snapshotTree(first), snapshotTree(second)]);
    expect(a).toEqual(b);
  });

  it("keeps runtime ids stable across compiles", async () => {
    const one = buildDistData(input, { localSourceFingerprints });
    const two = buildDistData(input, { localSourceFingerprints });
    expect(one.nodes.map((node) => node.id)).toEqual(two.nodes.map((node) => node.id));
    expect(one.edges.map((edge) => edge.id)).toEqual(two.edges.map((edge) => edge.id));
  });

  it("writes no timestamp into any published artifact", async () => {
    await main(["e1", "--route", ROUTE_KEY, "--staging", first], deps);
    const text = await readAllText(join(first, DIST_DIR));
    expect(text).not.toContain("generatedAt");
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });
```

- [ ] **Step 2: 写完全重建测试**

`parser/tests/test_rebuild_determinism.py`：

```python
"""Gate 2a：保留原书与 curation/ 时，删除 compiled/、dist/、local-sources/ 后可完整重建。

样书不在版本控制内（受版权保护，见 copyright-and-source-boundaries.md §2.1）。
缺书时整个模块跳过，CI 不依赖它们。本地跑：
    uv run --directory parser pytest tests/test_rebuild_determinism.py -v -s
"""

import hashlib
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
ROUTE = "negotiation-strategy--a13f2c"
#: bookKey 必须显式指定：中文文件名 slug 后为空，derive_book_key 会回退到 book-<hash8>，
#: 与 curation/books/{advantage,harvard} 对不上。
SAMPLES = [("advantage", "优势谈判.epub"), ("harvard", "哈佛商学院谈判课.epub")]

pytestmark = pytest.mark.skipif(
    not all((ROOT / "data" / "books" / name).is_file() for _, name in SAMPLES),
    reason="样书不在版本控制内；把 EPUB 放进 data/books/ 后本地运行",
)


def _tree_digest(root: Path) -> dict[str, str]:
    """相对路径 → 内容 hash。逐字节比较，不比较 mtime。"""
    return {
        str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _analyze_and_compile(staging: Path) -> None:
    for book_key, filename in SAMPLES:
        # --book-key 只在单文件输入时可用，所以逐本运行
        subprocess.run(
            ["uv", "run", "--directory", "parser", "books-to-knowledge-graph", "analyze",
             f"../data/books/{filename}", "--book-key", book_key, "--out", "../compiled"],
            cwd=ROOT, check=True,
        )
    subprocess.run(
        ["npm", "run", "compile", "-w", "@bkg/compiler", "--",
         "e1", "--route", ROUTE, "--staging", str(staging)],
        cwd=ROOT, check=True,
    )


def test_full_rebuild_is_byte_identical(tmp_path):
    before, after = tmp_path / "before", tmp_path / "after"

    _analyze_and_compile(before)
    for name in ("compiled", "dist", "local-sources"):
        shutil.rmtree(ROOT / name, ignore_errors=True)
    _analyze_and_compile(after)

    assert _tree_digest(before) == _tree_digest(after)


def test_rebuild_keeps_the_identity_candidates_stable(tmp_path):
    """运行时 id 的账本候选不得因为重建而漂移——那等于所有已发布 id 都换了身份。"""
    before, after = tmp_path / "before", tmp_path / "after"
    _analyze_and_compile(before)
    for name in ("compiled", "dist", "local-sources"):
        shutil.rmtree(ROOT / name, ignore_errors=True)
    _analyze_and_compile(after)

    pattern = "identity-next/**/identity.lock.next.json"
    before_candidates = sorted(
        (path.relative_to(before), path.read_bytes()) for path in before.glob(pattern)
    )
    after_candidates = sorted(
        (path.relative_to(after), path.read_bytes()) for path in after.glob(pattern)
    )

    # 两本书各一份 + Collection 一份。先断言非空和数量，避免错误 glob 让两个空集合相等。
    assert len(before_candidates) == 3
    assert before_candidates == after_candidates
```

- [ ] **Step 3: 本地运行**

```bash
uv run --directory parser pytest tests/test_rebuild_determinism.py -v -s
```

Expected: 2 passed（有样书时）或整模块跳过。

- [ ] **Step 4: 提交**

```bash
git add packages/compiler/src parser/tests/test_rebuild_determinism.py
git commit -m "test: verify repeat-compile and full-rebuild determinism"
```

---
## Task 14：Gate 2a 端到端验收

**Files:**
- Create: `docs/product/gate-2a-runtime-data.md`

- [ ] **Step 1: 用正式策展跑完整链路**

```bash
uv run --directory parser books-to-knowledge-graph analyze \
  "../data/books/优势谈判.epub" --book-key advantage --out ../compiled
```

```bash
uv run --directory parser books-to-knowledge-graph analyze \
  "../data/books/哈佛商学院谈判课.epub" --book-key harvard --out ../compiled
```

逐本运行并显式指定 `--book-key`：中文文件名 slug 后为空，`derive_book_key` 会回退到
`book-<hash8>`，与 `curation/books/{advantage,harvard}` 对不上（见 Task 13）。

```bash
npm run compile -w @bkg/compiler -- e1 \
  --route negotiation-strategy--a13f2c --staging .work/staging/e1
```

Expected 产物：

```text
.work/staging/e1/dist/data/
├── index.json
├── books/
│   ├── advantage.json
│   └── harvard.json
└── collections/negotiation-strategy--a13f2c/
    ├── collection.json
    ├── nodes.json          24 个节点
    ├── edges.json          5 条边（4 跨书 + 1 书内）
    ├── sources.json        24 条限长 quote
    └── views/overview.json 8 个主题覆盖 + 4 条连接摘要

.work/staging/e1/local-sources/
├── index.json
└── books/{advantage,harvard}/…

.work/staging/e1/identity-next/
├── books/
│   ├── advantage/identity.lock.next.json
│   └── harvard/identity.lock.next.json
└── collections/
    └── negotiation-strategy--a13f2c/identity.lock.next.json
```

- [ ] **Step 2: 逐条核对 Gate 2a**

| Gate 2a 判据 | 由谁保证 |
|---|---|
| E1 所需列表数据可由正式策展生成 | Task 6 `index.json` |
| E1 所需概览数据可由正式策展生成 | Task 5 `views/overview.json` |
| E1 所需单书数据可由正式策展生成 | Task 4 `books/<bookKey>.json` |
| E1 所需 Drawer 数据可由正式策展生成 | Task 2 + 3（nodes / edges / sources 三者引用闭合） |
| E1 所需来源数据可由正式策展生成 | Task 7 + Task 12 |
| `dist/` 整目录部署安全，不含完整原文 | Task 9 |
| 删除 `compiled/`、`dist/`、`local-sources/` 后可完整重建 | Task 13 `test_rebuild_determinism.py` |
| 重复编译得到相同运行时 id | Task 13 |
| 重复编译得到相同限长摘录 | Task 8 + Task 13 |
| 重复编译得到相同逐书来源指纹 | Task 7 + Task 13 |

- [ ] **Step 3: 写 `docs/product/gate-2a-runtime-data.md`**

按 `gate-1-negotiation-demo.md` 的体例记录：编译身份（`curationFingerprint`、
`publicationFingerprint`、逐书 `localSourceFingerprint`）、产物规模、引文预算实测占用与
余量、遗留风险。

**不要**把原文摘录写进这份报告——它进版本控制。

- [ ] **Step 4: 提交**

```bash
git add docs/product/gate-2a-runtime-data.md
git commit -m "docs(product): record gate 2a runtime data result"
```

---

## 阶段验收

```bash
npm test
```

Expected: 全部通过。新增约 83 tests（Schema 10 + Compiler 60 + Parser 13）。

```bash
uv run --directory parser pytest -v
```

Expected: 全部通过；无样书时 `test_gate0.py` 跳过。

```bash
uv run --directory parser pytest tests/test_rebuild_determinism.py -v -s
```

Expected: 重建逐字节一致；无样书时整模块跳过。

```bash
git status --short
```

Expected: 无 `compiled/`、`dist/`、`local-sources/`、`identity-next/`、`.work/`、`data/` 条目。

---

## 完成条件

P0-D1 完成的判据是：`compile e1` 用正式策展数据退出码 0，`test_rebuild_determinism.py` 通过，
`docs/product/gate-2a-runtime-data.md` 已提交，且**权威 `identity.lock.json` 仍不存在**——
它由 P0-D3 在全部检查通过后首次写入。

Gate 2a 通过后，P0-E1 可以开始，P0-D2 可以与 E1 并行。

---

## 实施后独立审查修正

P0-D1 全量实现完成后，独立 code review 追加并验证了以下运行时合同。它们属于
本阶段完成条件，不推迟到后续阶段：

1. 正式 `compile e1` 必须用当前 curation 重新执行 Gate 1 evaluator，并要求磁盘上的
   assessment 与 canonical report 完全匹配；旧报告、遗漏评估或失败关系不能进入运行时数据。
2. `SourceSpan.quote` 从已确认来源的 `quoteHint` 选择核验片段，不机械截取来源范围开头；
   registry 同时覆盖 curation、UI 与 Skill，并以所有出口中的最长版本去重计量。
3. `SourceSpan.display.paragraphStart/End` 是章内显示位置，定位仍只使用 `anchorIds`，不暴露或
   复用全书段落序号。
4. `compile e1` 接受多个 `--route` 并在一次 staging 替换中生成完整 Collection index；
   重复 route、同路径不同内容和同 key 不同书籍内容必须失败，不能静默覆盖。
5. Collection 声明的 `bookKeys` 顺序决定稳定 `displayIndex` 与 `colorToken`；新增书籍采用
   `book-N` token，不在 Schema 层把通用 Collection 限制为最多六本。
6. 逐书 identity ledger 的 manifest hash 只绑定该书的 Book Map、来源锁、Book Package 与
   publication fingerprint；Collection ledger 才绑定 Collection 与跨书连接。
7. 相对 `--staging` 从 workspace root 解析，不受 npm workspace 改写 `process.cwd()` 影响；
   `validateOutputs()` 同时校验 `local-sources/index.json`。
8. publication fingerprint 使用显式 Compiler publication version，不使用阶段名作为长期
   版本身份。

import type { Page } from "@playwright/test";

/**
 * Gate 3a 布局回归专用的最小合成数据集：只需要通过 @bkg/schema 校验，不依赖开发机已经
 * 发布过的正式书。单书 Collection（列表直接进入单书地图），覆盖单书地图、节点详情、
 * 来源浏览三个页面需要的全部字段，另加一个 unavailable-chapter 场景所需的本地来源缺口。
 */
export const ROUTE_KEY = "e2e-fixture--f00e2e";
export const BOOK_KEY = "e2e-book";
export const FINGERPRINT = "lsrc_e2efix00";

export const DIST_INDEX = {
  schemaVersion: 1,
  collections: [
    {
      collectionId: "019d3a10-0000-7000-8000-000000000001",
      routeKey: ROUTE_KEY,
      name: "E2E 布局回归夹具",
      description: "只用于 Playwright 布局回归的合成数据。",
      books: [{ bookKey: BOOK_KEY, title: "E2E 示例书", displayIndex: 1, colorToken: "book-1" }],
      bookCount: 1,
      presentationCount: 1,
      crossBookEdgeCount: 0,
      hasSkill: false,
    },
  ],
};

export const COLLECTION = {
  id: "019d3a10-0000-7000-8000-000000000001",
  name: "E2E 布局回归夹具",
  description: "只用于 Playwright 布局回归的合成数据。",
  slug: "e2e-fixture",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2e-fixture",
  skillBrowsePath: "dist/skills/e2e-fixture--f00e2e",
  bookKeys: [BOOK_KEY],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

export const BOOK = {
  schemaVersion: 3,
  key: BOOK_KEY,
  displayIndex: 1,
  title: "E2E 示例书",
  fullTitle: "E2E 示例书完整书名",
  author: "Fixture Author",
  language: "zh-CN",
  focusSummary: "布局回归用的最小示例书。",
  colorToken: "book-1",
  localSourceFingerprint: FINGERPRINT,
  outline: [
    { chapterKey: "ch01", title: "第一章：示例章节", order: 1, digestPath: "books/e2e-book/chapter-digests/ch01.json", digestState: "ready" },
    { chapterKey: "ch02", title: "第二章：另一个示例章节", order: 2, digestPath: null, digestState: "unavailable" },
  ],
  themes: [
    { key: "theme-a", title: "示例主题", summary: "示例主题说明。它只用于验证已发布主题摘要。", nodeIds: ["n_1", "n_2"] },
  ],
  nodeIds: ["n_1", "n_2"],
  internalEdgeIds: ["e_1"],
  canvas: {
    layout: "containers" as const,
    groups: [
      { id: "g1", key: "group-a", bookKey: BOOK_KEY, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
      { id: "g2", key: "group-b", bookKey: BOOK_KEY, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    ],
    positions: {},
    edgeIds: [],
  },
};

export const CHAPTER_01_DIGEST = {
  schemaVersion: 1,
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  summary: { text: "示例章节摘要。", sourceKeys: [`${BOOK_KEY}/s1`] },
  concepts: [],
  methods: [{
    key: "example-method",
    title: "示例方法",
    whenToUse: "需要验证章节摘要展示时。",
    how: ["阅读摘要。"],
    whyItWorks: "它覆盖页面的完整方法结构。",
    sourceKeys: [`${BOOK_KEY}/s1`],
    limitations: [],
    promotedNodeIds: ["n_1"],
  }],
  mechanisms: [],
  conditions: [],
  limitations: [],
};

export const NODES = [
  {
    id: "n_1",
    type: "method",
    title: "示例知识点一",
    summary: "这是第一个示例知识点的概要文字，用来验证布局与截断行为。",
    bookKey: BOOK_KEY,
    sourceKeys: [`${BOOK_KEY}/s1`],
    provenance: "author_explicit",
    titleSource: "author_term",
  },
  {
    id: "n_2",
    type: "claim",
    title: "示例知识点二",
    summary: "这是第二个示例知识点的概要文字，同样用于布局回归。",
    bookKey: BOOK_KEY,
    sourceKeys: [`${BOOK_KEY}/s2`],
    provenance: "author_implied",
    titleSource: "curated_label",
  },
];

export const EDGES = [
  {
    id: "e_1",
    from: "n_1",
    to: "n_2",
    type: "followed_by",
    explanation: "示例知识点一之后接续示例知识点二，仅用于布局回归。",
    evidenceSourceKeys: [`${BOOK_KEY}/s1`],
    provenance: "agent_curated",
    crossBook: false,
  },
];

export const SOURCES = [
  {
    key: `${BOOK_KEY}/s1`,
    bookKey: BOOK_KEY,
    chapterKey: "ch01",
    anchorIds: ["pa_e2e02"],
    quote: "这是可携带的限长引用示例文本。",
    display: { chapterLabel: "第一章：示例章节", paragraphStart: 2, paragraphEnd: 2, physicalLocation: null },
    referencedByNodeIds: ["n_1"],
  },
  {
    key: `${BOOK_KEY}/s2`,
    bookKey: BOOK_KEY,
    chapterKey: "ch01",
    anchorIds: ["pa_e2e04"],
    quote: "这是第二条可携带引用示例文本。",
    display: { chapterLabel: "第一章：示例章节", paragraphStart: 4, paragraphEnd: 4, physicalLocation: null },
    referencedByNodeIds: ["n_2"],
  },
];

export const OVERVIEW = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  themeCoverage: [{ bookKey: BOOK_KEY, key: "theme-a", title: "示例主题", summary: "示例主题说明。它只用于验证已发布主题摘要。", nodeCount: 2, nodeIds: ["n_1", "n_2"] }],
  connections: [],
  recommendedConnectionKeys: [],
};

export const VIEW_INDEX = {
  schemaVersion: 2 as const,
  routeKey: ROUTE_KEY,
  books: [{ bookKey: BOOK_KEY, title: BOOK.title, displayIndex: BOOK.displayIndex }],
  totalNodeCount: NODES.length,
  entries: [{
    viewKey: "knowledge-canvas",
    presetKey: "full-graph",
    type: "canvas" as const,
    kind: "full-graph" as const,
    title: "完整全景",
    priority: 0,
    requiredForRelease: true,
    quickAccess: true,
    conclusion: null,
    reason: "布局回归夹具的完整视图。",
    bookKeys: [BOOK_KEY],
    nodeIds: NODES.map((node) => node.id),
    nodeCount: NODES.length,
    relationTypes: ["followed_by" as const],
  }],
};

export const LOCAL_SOURCE_ROOT_INDEX = { books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] };

export const LOCAL_SOURCE_BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: FINGERPRINT,
  chapters: [
    { chapterKey: "ch01", title: "第一章：示例章节", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
  ],
};

export const CHAPTER_01 = {
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  title: "第一章：示例章节",
  paragraphs: [
    { anchorId: "pa_e2e01", order: 1, text: "示例章节第一段，用于填充正文长度以观察折行效果。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_e2e02", order: 2, text: "这是可携带的限长引用示例文本。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_e2e03", order: 3, text: "示例章节第三段，同样是填充文字。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_e2e04", order: 4, text: "这是第二条可携带引用示例文本。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_e2e05", order: 5, text: "示例章节第五段，收尾用的填充文字。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
  ],
};

async function jsonRoute(page: Page, path: string, body: unknown): Promise<void> {
  await page.route(path, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) }));
}

async function textRoute(page: Page, path: string, body: string): Promise<void> {
  await page.route(path, (route) => route.fulfill({ contentType: "text/plain", body }));
}

/**
 * 一次性挂好本夹具集覆盖的全部 /data 与 /local-sources 路由；调用方仍可以在这之后
 * 用更具体的 page.route() 覆盖单个路径，制造 unavailable/mismatch/损坏等场景。
 */
export async function registerRuntimeFixtures(page: Page): Promise<void> {
  await jsonRoute(page, "**/data/index.json", DIST_INDEX);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/collection.json`, COLLECTION);
  await jsonRoute(page, `**/data/books/${BOOK_KEY}.json`, BOOK);
  await jsonRoute(page, `**/data/books/${BOOK_KEY}/chapter-digests/ch01.json`, CHAPTER_01_DIGEST);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/nodes.json`, NODES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/edges.json`, EDGES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/sources.json`, SOURCES);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/views/overview.json`, OVERVIEW);
  await jsonRoute(page, `**/data/collections/${ROUTE_KEY}/views/index.json`, VIEW_INDEX);
  await jsonRoute(page, "**/local-sources/index.json", LOCAL_SOURCE_ROOT_INDEX);
  await jsonRoute(page, `**/local-sources/books/${BOOK_KEY}/index.json`, LOCAL_SOURCE_BOOK_INDEX);
  await jsonRoute(page, `**/local-sources/books/${BOOK_KEY}/chapters/ch01.json`, CHAPTER_01);
}

// ---------------------------------------------------------------------------
// Gate 3b 专用的两书夹具：两本书、三条跨书关系、五种 Canvas kind、一条含 phase 分组和
// branch 的 MethodChain，以及一份安全 Skill 文件集。与上面 Gate 3a 的单书夹具完全独立
// （不同 routeKey/collectionId），两套夹具可以在不同测试文件里各自注册而不冲突。
// ---------------------------------------------------------------------------
export const E2_ROUTE_KEY = "e2e-fixture-e2--f00e2b";
export const E2_BOOK_A = "e2e-book-a";
export const E2_BOOK_B = "e2e-book-b";
const E2_FINGERPRINT = "lsrc_e2efixe2";

export const E2_DIST_INDEX = {
  schemaVersion: 1,
  collections: [
    {
      collectionId: "019d3a40-0000-7000-8000-000000000001",
      routeKey: E2_ROUTE_KEY,
      name: "E2E Gate 3b 双书夹具",
      description: "只用于 Playwright Gate 3b 回归的合成两书数据。",
      books: [
        { bookKey: E2_BOOK_A, title: "E2E 示例书 A", displayIndex: 1, colorToken: "book-1" },
        { bookKey: E2_BOOK_B, title: "E2E 示例书 B", displayIndex: 2, colorToken: "book-2" },
      ],
      bookCount: 2,
      presentationCount: 5,
      crossBookEdgeCount: 3,
      hasSkill: true,
    },
  ],
};

export const E2_COLLECTION = {
  id: "019d3a40-0000-7000-8000-000000000001",
  name: "E2E Gate 3b 双书夹具",
  description: "只用于 Playwright Gate 3b 回归的合成两书数据。",
  slug: "e2e-fixture-e2",
  routeKey: E2_ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2e-fixture-e2",
  skillBrowsePath: `dist/skills/${E2_ROUTE_KEY}`,
  bookKeys: [E2_BOOK_A, E2_BOOK_B],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const E2_THEME_A = {
  key: "theme-a",
  title: "主题 A",
  summary: "主题 A 汇集示例书 A 中用于验证全景矩阵的两个知识点。",
  nodeIds: ["n_a1", "n_a2"],
} as const;

const E2_THEME_B = {
  key: "theme-b",
  title: "主题 B",
  summary: "主题 B 汇集示例书 B 中用于验证跨书关系的两个知识点。",
  nodeIds: ["n_b1", "n_b2"],
} as const;

function e2Book(
  key: string,
  displayIndex: number,
  title: string,
  nodeIds: readonly string[],
  themes: readonly { readonly key: string; readonly title: string; readonly summary: string; readonly nodeIds: readonly string[] }[],
) {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "Fixture Author",
    language: "zh-CN",
    focusSummary: `${title} 的重点摘要。`,
    colorToken: `book-${displayIndex}` as const,
    localSourceFingerprint: E2_FINGERPRINT,
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" as const }],
    themes: themes.map((theme) => ({ ...theme, nodeIds: [...theme.nodeIds] })),
    nodeIds,
    internalEdgeIds: key === E2_BOOK_A ? ["e_4"] : [],
    canvas: {
      layout: "containers" as const,
      groups: [
        { id: "g1", key: "group-a", bookKey: key, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
        { id: "g2", key: "group-b", bookKey: key, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
      ],
      positions: {},
      edgeIds: [],
    },
  };
}

export const E2_BOOKS = [
  e2Book(E2_BOOK_A, 1, "E2E 示例书 A", ["n_a1", "n_a2"], [E2_THEME_A]),
  e2Book(E2_BOOK_B, 2, "E2E 示例书 B", ["n_b1", "n_b2"], [E2_THEME_B]),
];

export const E2_NODES = [
  { id: "n_a1", type: "method" as const, title: "识别谈判僵局", summary: "概要 A1。", bookKey: E2_BOOK_A, sourceKeys: [`${E2_BOOK_A}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_a2", type: "claim" as const, title: "策略会改变对方反应", summary: "概要 A2。", bookKey: E2_BOOK_A, sourceKeys: [`${E2_BOOK_A}/s1`], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_b1", type: "claim" as const, title: "聚焦利益而非立场", summary: "概要 B1。", bookKey: E2_BOOK_B, sourceKeys: [`${E2_BOOK_B}/s1`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_b2", type: "claim" as const, title: "先扩大蛋糕再分配", summary: "概要 B2。", bookKey: E2_BOOK_B, sourceKeys: [`${E2_BOOK_B}/s1`], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_syn", type: "claim" as const, title: "两本书共同强调的原则", summary: "综合概要。", bookKey: null, sourceKeys: [], provenance: "ai_synthesis" as const, titleSource: "curated_label" as const, supportedBy: ["n_a1", "n_b1"] },
];

// 三条跨书边全部连接 E2_BOOK_A/E2_BOOK_B 的真实节点；另有一条书内边用于验证关系聚焦
// 会在父级绘制层提升后隐藏不匹配的关系，不会把无关线一起盖到卡片上。
export const E2_EDGES = [
  { id: "e_1", from: "n_a1", to: "n_b1", type: "supports" as const, explanation: "两本书在识别僵局上互相印证。", evidenceSourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`], provenance: "agent_curated" as const, crossBook: true },
  { id: "e_2", from: "n_a2", to: "n_b1", type: "complementary_combination" as const, explanation: "策略和利益视角互补。", evidenceSourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`], provenance: "agent_curated" as const, crossBook: true },
  { id: "e_3", from: "n_a1", to: "n_b2", type: "different_levels" as const, explanation: "诊断僵局与扩大蛋糕处于不同层级。", evidenceSourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`], provenance: "agent_curated" as const, crossBook: true },
  { id: "e_4", from: "n_a1", to: "n_a2", type: "followed_by" as const, explanation: "书内策略顺序。", evidenceSourceKeys: [`${E2_BOOK_A}/s1`], provenance: "agent_curated" as const, crossBook: false },
];

export const E2_SOURCES = [
  { key: `${E2_BOOK_A}/s1`, bookKey: E2_BOOK_A, chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q1", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_a1", "n_a2"] },
  { key: `${E2_BOOK_B}/s1`, bookKey: E2_BOOK_B, chapterKey: "ch01", anchorIds: ["pa_1"], quote: "q2", display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null }, referencedByNodeIds: ["n_b1", "n_b2"] },
];

function e2PresetGroups() {
  return [
    { id: "g1", key: "book-a", bookKey: E2_BOOK_A, parentGroupId: null, title: "E2E 示例书 A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g1s", key: "theme-a", bookKey: E2_BOOK_A, parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_a1", "n_a2"] },
    { id: "g2", key: "book-b", bookKey: E2_BOOK_B, parentGroupId: null, title: "E2E 示例书 B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2s", key: "theme-b", bookKey: E2_BOOK_B, parentGroupId: "g2", title: "主题 B", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_b1", "n_b2"] },
    { id: "g3", key: "synthesis", bookKey: null, parentGroupId: null, title: "综合", order: 3, kind: "convergence" as const, placement: null, nodeIds: ["n_syn"] },
  ];
}

function e2Preset(key: string, kind: "full-graph" | "common-question" | "layered" | "multi-perspective" | "local-bridge", title: string, priority: number, subject?: string) {
  return {
    key,
    kind,
    title,
    reason: "占位理由。",
    priority,
    requiredForRelease: true,
    ...(subject ? { subject } : {}),
    groups: e2PresetGroups(),
    focusNodeIds: [],
    highlightEdgeIds: ["e_1"],
    layoutEdgeIds: ["e_1", "e_2", "e_3", "e_4"],
    supportLinks: [{ fromNodeId: "n_a1", toSynthesisNodeId: "n_syn" }, { fromNodeId: "n_b1", toSynthesisNodeId: "n_syn" }],
    positions: { n_a1: { x: 0, y: 0 }, n_a2: { x: 0, y: 200 }, n_b1: { x: 400, y: 0 }, n_b2: { x: 400, y: 200 }, n_syn: { x: 200, y: 300 } },
    fitNodeIds: ["n_a1", "n_a2", "n_b1", "n_b2", "n_syn"],
    fitPadding: 48,
    dimNonFocus: false,
    quickAccess: true,
    guide: kind === "full-graph" ? null : {
      summary: "说明这个测试视图。",
      conclusion: "结合两本书理解这个视图。",
      steps: [{
        key: "connect-books",
        title: "连接两本书",
        explanation: "先识别两端知识，再理解它们的关系。",
        why: "关系需要同时由两个节点和来源支撑。",
        how: ["阅读第一个节点", "对照第二个节点"],
        nodeIds: ["n_a1", "n_b1"],
        edgeIds: ["e_1"],
        sourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`],
      }],
      conditions: [{ text: "两本书都包含相关知识。", sourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`] }],
      limitations: [{ text: "这个测试导读不代表完整策展。", sourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`] }],
    },
  };
}

export const E2_PRESETS = [
  e2Preset("full-graph", "full-graph", "完整全景", 0),
  e2Preset("common-question", "common-question", "共答一问", 1, "共同问题主题"),
  e2Preset("layered", "layered", "分层视角", 2, "层级主题"),
  e2Preset("multi-perspective", "multi-perspective", "多重视角", 3, "视角主题"),
  e2Preset("local-bridge", "local-bridge", "局部桥梁", 4),
];

export const E2_KNOWLEDGE_PRESENTATION = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas" as const,
  routeKey: E2_ROUTE_KEY,
  layoutFingerprint: "lay_e2efixe2",
  presets: E2_PRESETS,
};

export const E2_METHOD_CHAIN = {
  schemaVersion: 2,
  type: "method-chain" as const,
  key: "opening-moves",
  title: "开局步骤",
  goal: "先识别僵局，再回到共同利益。",
  requiredForRelease: true,
  entryNodeIds: ["n_a1"],
  steps: [
    { nodeId: "n_a1", role: "judgment" as const },
    { nodeId: "n_b1", role: "principle" as const },
  ],
  transitions: [{ fromNodeId: "n_a1", toNodeId: "n_b1", edgeId: "e_1" }],
  // 单节点分支没有内部相邻边；fromNodeId 只决定 disclosure 附着位置。
  branches: [{ when: "对方拒绝讨论核心争议", fromNodeId: "n_a1", nodeIds: ["n_b2"], edgeIds: [] }],
  phases: [
    { key: "phase-a", title: "评估僵局", nodeIds: ["n_a1"] },
    { key: "phase-b", title: "回到利益", nodeIds: ["n_b1"] },
  ],
  guide: {
    summary: "说明测试方法链。",
    conclusion: "先识别僵局，再回到共同利益。",
    steps: [
      {
        key: "diagnose",
        title: "识别僵局",
        explanation: "先判断谈判为什么停滞。",
        why: "正确诊断才能选择下一步。",
        how: ["识别反复出现的立场"],
        nodeIds: ["n_a1", "n_b2"],
        edgeIds: [],
        sourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`],
      },
      {
        key: "return-to-interests",
        title: "回到共同利益",
        explanation: "把诊断连接到利益讨论。",
        why: "共同利益可以形成新的推进空间。",
        how: ["列出双方仍然共享的目标"],
        nodeIds: ["n_b1"],
        edgeIds: ["e_1"],
        sourceKeys: [`${E2_BOOK_A}/s1`, `${E2_BOOK_B}/s1`],
      },
    ],
    conditions: [{ text: "双方仍愿继续讨论。", sourceKeys: [`${E2_BOOK_A}/s1`] }],
    limitations: [{ text: "不覆盖所有谈判情境。", sourceKeys: [`${E2_BOOK_B}/s1`] }],
  },
};

export const E2_VIEW_INDEX = {
  schemaVersion: 2,
  routeKey: E2_ROUTE_KEY,
  books: E2_BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })),
  totalNodeCount: E2_NODES.length,
  entries: [
    ...E2_PRESETS.map((p) => ({
      viewKey: "knowledge-canvas" as const,
      presetKey: p.key,
      type: "canvas" as const,
      kind: p.kind,
      title: p.title,
      priority: p.priority,
      requiredForRelease: true,
      quickAccess: true,
      conclusion: p.guide?.conclusion ?? null,
      reason: p.reason,
      bookKeys: [E2_BOOK_A, E2_BOOK_B],
      nodeIds: Object.keys(p.positions).sort(),
      nodeCount: Object.keys(p.positions).length,
      relationTypes: ["complementary_combination", "different_levels", "followed_by", "supports"] as const,
    })),
    {
      viewKey: "opening-moves",
      presetKey: null,
      type: "method-chain" as const,
      kind: null,
      title: "开局步骤",
      priority: 5,
      requiredForRelease: true,
      quickAccess: false,
      conclusion: E2_METHOD_CHAIN.guide.conclusion,
      reason: E2_METHOD_CHAIN.goal,
      bookKeys: [E2_BOOK_A, E2_BOOK_B],
      nodeIds: ["n_a1", "n_b1", "n_b2"],
      nodeCount: 3,
      relationTypes: ["supports"],
    },
  ],
};

export const E2_CONNECTIONS = [
  { connectionKey: "c1", edgeId: "e_1", title: "困境破局的具体抓手", type: "supports" as const, explanation: "两本书互相印证。", bookKeys: [E2_BOOK_A, E2_BOOK_B], nodeIds: ["n_a1", "n_b1"], target: { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: "full-graph" } },
  { connectionKey: "c2", edgeId: "e_2", title: "策略与利益的互补组合", type: "complementary_combination" as const, explanation: "策略和利益视角互补。", bookKeys: [E2_BOOK_A, E2_BOOK_B], nodeIds: ["n_a2", "n_b1"], target: { type: "method-chain" as const, viewKey: "opening-moves", presetKey: null } },
  { connectionKey: "c3", edgeId: "e_3", title: "诊断与扩大蛋糕的层级差异", type: "different_levels" as const, explanation: "诊断僵局与扩大蛋糕处于不同层级。", bookKeys: [E2_BOOK_A, E2_BOOK_B], nodeIds: ["n_a1", "n_b2"], target: null },
];

export const E2_OVERVIEW = {
  schemaVersion: 2,
  routeKey: E2_ROUTE_KEY,
  themeCoverage: [
    { bookKey: E2_BOOK_A, ...E2_THEME_A, nodeCount: 2 },
    { bookKey: E2_BOOK_B, ...E2_THEME_B, nodeCount: 2 },
  ],
  connections: E2_CONNECTIONS,
  recommendedConnectionKeys: ["c1", "c2", "c3"],
};

export const E2_SKILL_MANIFEST = {
  schemaVersion: 4 as const,
  key: "e2e-fixture-e2",
  name: "E2E Gate 3b 双书夹具",
  collectionId: "019d3a40-0000-7000-8000-000000000001",
  sourceBookKeys: [E2_BOOK_A, E2_BOOK_B],
  skillBrowsePath: `dist/skills/${E2_ROUTE_KEY}`,
  entryFile: "SKILL.md" as const,
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" as const },
    { path: "agents/openai.yaml", mediaType: "application/yaml" as const },
    { path: "books/index.md", mediaType: "text/markdown" as const },
    { path: "catalog.md", mediaType: "text/markdown" as const },
    { path: "catalog/index.json", mediaType: "application/json" as const },
    { path: "glossary/index.md", mediaType: "text/markdown" as const },
    { path: "modules/index.md", mediaType: "text/markdown" as const },
    { path: "modules/opening-moves.md", mediaType: "text/markdown" as const },
    { path: "playbooks/index.md", mediaType: "text/markdown" as const },
    { path: "reference.json", mediaType: "application/json" as const },
    { path: "references/index.json", mediaType: "application/json" as const },
  ],
  moduleKeys: ["opening-moves"],
  modules: [{
    moduleKey: "opening-moves",
    title: "打破僵局",
    category: "question" as const,
    conclusion: "先识别僵局，再恢复谈判动力。",
    webPath: `/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=opening-moves`,
  }],
  mode: "multi_book" as const,
  capabilities: {
    fullChapterKnowledge: false, authoredReasoningModules: true, portableSourceQuotes: true,
    localSourceResolution: false, groundedQuestionAnswering: false, evidenceInsufficiency: false,
    crossBookRelations: true, crossBookComparison: true,
  },
  catalogPath: "catalog/index.json" as const,
  moduleIndexPath: "modules/index.md" as const,
  bookIndexPath: "books/index.md" as const,
  glossaryIndexPath: "glossary/index.md" as const,
  playbookIndexPath: "playbooks/index.md" as const,
  sourceIndexPath: "references/index.json" as const,
};

export const E2_SKILL_MD = "# E2E Gate 3b 双书夹具\n\n[打破僵局](modules/opening-moves.md)";
export const E2_SKILL_MODULE_MD = "# 打破僵局\n\n模块内容。";
export const E2_SKILL_REFERENCE_JSON = '{"a":1}';

export const E2_LOCAL_SOURCE_ROOT_INDEX = {
  books: E2_BOOKS.map((book) => ({ bookKey: book.key, path: `books/${book.key}/index.json` })),
};

const E2_LOCAL_SOURCE_BOOK_INDEXES = Object.fromEntries(
  E2_BOOKS.map((book) => [book.key, {
    bookKey: book.key,
    localSourceFingerprint: E2_FINGERPRINT,
    chapters: [{
      chapterKey: "ch01",
      title: "第一章",
      path: "chapters/ch01.json",
      sha256: `sha256:${"a".repeat(64)}`,
    }],
  }]),
);

const E2_LOCAL_SOURCE_CHAPTERS = Object.fromEntries(
  E2_BOOKS.map((book) => [book.key, {
    bookKey: book.key,
    chapterKey: "ch01",
    title: "第一章",
    paragraphs: [
      { anchorId: "pa_1", order: 1, text: `${book.title} 的第一段本地原文，用于验证 Sources reader。`, sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
      { anchorId: "pa_2", order: 2, text: "第二段正文用于保持章节阅读的完整层次。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
      { anchorId: "pa_3", order: 3, text: "第三段正文用于观察锚点和段落间距。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    ],
  }]),
);

/** 与 registerRuntimeFixtures 完全独立的第二套夹具，专供 Gate 3b 使用。 */
export async function registerE2RuntimeFixtures(page: Page): Promise<void> {
  await jsonRoute(page, "**/data/index.json", E2_DIST_INDEX);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/collection.json`, E2_COLLECTION);
  await jsonRoute(page, `**/data/books/${E2_BOOK_A}.json`, E2_BOOKS[0]);
  await jsonRoute(page, `**/data/books/${E2_BOOK_B}.json`, E2_BOOKS[1]);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/nodes.json`, E2_NODES);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/edges.json`, E2_EDGES);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/sources.json`, E2_SOURCES);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/knowledge-canvas.json`, E2_KNOWLEDGE_PRESENTATION);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/views/index.json`, E2_VIEW_INDEX);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/views/opening-moves.json`, E2_METHOD_CHAIN);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/views/overview.json`, E2_OVERVIEW);
  await jsonRoute(page, `**/data/collections/${E2_ROUTE_KEY}/skill.json`, E2_SKILL_MANIFEST);
  await textRoute(page, `**/skills/${E2_ROUTE_KEY}/SKILL.md`, E2_SKILL_MD);
  await textRoute(page, `**/skills/${E2_ROUTE_KEY}/modules/opening-moves.md`, E2_SKILL_MODULE_MD);
  await textRoute(page, `**/skills/${E2_ROUTE_KEY}/reference.json`, E2_SKILL_REFERENCE_JSON);
  await jsonRoute(page, "**/local-sources/index.json", E2_LOCAL_SOURCE_ROOT_INDEX);
  for (const book of E2_BOOKS) {
    await jsonRoute(page, `**/local-sources/books/${book.key}/index.json`, E2_LOCAL_SOURCE_BOOK_INDEXES[book.key]);
    await jsonRoute(page, `**/local-sources/books/${book.key}/chapters/ch01.json`, E2_LOCAL_SOURCE_CHAPTERS[book.key]);
  }
}

// Visual convergence is deliberately exercised with nine books. Keeping this route separate from
// the semantic Gate 3b fixture prevents scale-only sample data from weakening the two-book contract
// tests while still making the approved prototype's horizontal rail observable in screenshots.
export const EXPLORE_VISUAL_ROUTE_KEY = "e2e-explore-visual--f00e29";
const EXPLORE_VISUAL_BOOK_TITLES = [
  "优势谈判", "哈佛商学院谈判课", "原则谈判", "高难度对话", "谈判心理学",
  "国际商务谈判", "冲突调解实务", "组织协商", "非暴力沟通",
] as const;
const EXPLORE_VISUAL_BOOK_KEYS = EXPLORE_VISUAL_BOOK_TITLES.map((_, index) => `visual-book-${index + 1}`);
const EXPLORE_VISUAL_THEMES = EXPLORE_VISUAL_BOOK_KEYS.map((bookKey, index) => ({
  key: `theme-${index + 1}`,
  title: ["开局与议价", "流程与利益", "人与问题", "对话安全", "认知偏差", "文化差异", "中立调解", "内部授权", "观察与需要"][index]!,
  summary: `第 ${index + 1} 本书的策展主题摘要，用于验证九本书的横向全景密度。`,
  nodeIds: [`n_visual${index + 1}`],
}));
export const EXPLORE_VISUAL_BOOKS = EXPLORE_VISUAL_BOOK_KEYS.map((bookKey, index) => e2Book(
  bookKey,
  index + 1,
  EXPLORE_VISUAL_BOOK_TITLES[index]!,
  [`n_visual${index + 1}`],
  [EXPLORE_VISUAL_THEMES[index]!],
));
export const EXPLORE_VISUAL_NODES = EXPLORE_VISUAL_BOOK_KEYS.map((bookKey, index) => ({
  id: `n_visual${index + 1}`,
  type: "method" as const,
  title: `${EXPLORE_VISUAL_THEMES[index]!.title}的核心方法`,
  summary: `${EXPLORE_VISUAL_THEMES[index]!.summary} 这个知识点提供可展开的详情。`,
  bookKey,
  sourceKeys: [`${bookKey}/s1`],
  provenance: "author_explicit" as const,
  titleSource: "author_term" as const,
}));
export const EXPLORE_VISUAL_SOURCES = EXPLORE_VISUAL_BOOK_KEYS.map((bookKey, index) => ({
  key: `${bookKey}/s1`, bookKey, chapterKey: "ch01", anchorIds: [`pa_visual${index + 1}`],
  quote: `第 ${index + 1} 本书的限长来源引文。`,
  display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null },
  referencedByNodeIds: [`n_visual${index + 1}`],
}));
export const EXPLORE_VISUAL_EDGES = [{
  id: "e_visual1",
  from: "n_visual1",
  to: "n_visual2",
  type: "complementary_combination" as const,
  explanation: "开局议价与利益分析互相补充，构成跨书比较的第一组关系。",
  evidenceSourceKeys: [`${EXPLORE_VISUAL_BOOK_KEYS[0]}/s1`, `${EXPLORE_VISUAL_BOOK_KEYS[1]}/s1`],
  provenance: "agent_curated" as const,
  crossBook: true,
}];
const EXPLORE_VISUAL_GROUPS = EXPLORE_VISUAL_BOOK_KEYS.flatMap((bookKey, index) => [
  { id: `visual-group-${index + 1}`, key: `book-${index + 1}`, bookKey, parentGroupId: null, title: EXPLORE_VISUAL_BOOK_TITLES[index]!, order: index + 1, kind: "book" as const, placement: null, nodeIds: [] },
  { id: `visual-theme-group-${index + 1}`, key: `theme-${index + 1}`, bookKey, parentGroupId: `visual-group-${index + 1}`, title: EXPLORE_VISUAL_THEMES[index]!.title, order: 1, kind: "semantic" as const, placement: null, nodeIds: [`n_visual${index + 1}`] },
]);
const EXPLORE_VISUAL_PRESET = {
  ...E2_PRESETS[0]!,
  groups: EXPLORE_VISUAL_GROUPS,
  focusNodeIds: [],
  highlightEdgeIds: [],
  layoutEdgeIds: EXPLORE_VISUAL_EDGES.map((edge) => edge.id),
  supportLinks: [],
  positions: Object.fromEntries(EXPLORE_VISUAL_NODES.map((node, index) => [node.id, { x: (index % 3) * 400, y: Math.floor(index / 3) * 200 }])),
  fitNodeIds: EXPLORE_VISUAL_NODES.map((node) => node.id),
};
const EXPLORE_VISUAL_TOPIC_PRESETS = ([
  ["common-question", "common-question", "如何让停滞的谈判重新推进？", "诊断停滞并重建推进条件。"],
  ["power-sources", "layered", "谈判力量来自哪里？", "从位置、信息和流程理解谈判力量。"],
  ["process-bridge", "local-bridge", "从重建动力到掌控流程", "把动力诊断转化为流程行动。"],
  ["audience-bridge", "multi-perspective", "从积累动力到照顾幕后听众", "把谈判节奏与结果表达组合起来。"],
] as const).map(([key, kind, title, conclusion], index) => ({
  ...e2Preset(key, kind, title, index + 1, title),
  groups: EXPLORE_VISUAL_GROUPS.slice(0, 4),
  focusNodeIds: ["n_visual1", "n_visual2"],
  highlightEdgeIds: [EXPLORE_VISUAL_EDGES[0]!.id], layoutEdgeIds: [EXPLORE_VISUAL_EDGES[0]!.id], supportLinks: [],
  positions: { n_visual1: { x: 0, y: 0 }, n_visual2: { x: 400, y: 0 } },
  fitNodeIds: ["n_visual1", "n_visual2"],
  guide: {
    summary: conclusion, conclusion,
    steps: [{
      key: "compare", title: "对照两本书", explanation: conclusion, why: "两个视角共同构成完整判断。",
      how: ["先看第一本书", "再与第二本书对照"], nodeIds: ["n_visual1", "n_visual2"], edgeIds: [EXPLORE_VISUAL_EDGES[0]!.id],
      sourceKeys: [`${EXPLORE_VISUAL_BOOK_KEYS[0]}/s1`, `${EXPLORE_VISUAL_BOOK_KEYS[1]}/s1`],
    }],
    conditions: [{ text: "两本书都提供相关知识。", sourceKeys: [`${EXPLORE_VISUAL_BOOK_KEYS[0]}/s1`] }],
    limitations: [{ text: "样例只用于视觉回归。", sourceKeys: [`${EXPLORE_VISUAL_BOOK_KEYS[1]}/s1`] }],
  },
}));
export const EXPLORE_VISUAL_PRESETS = [EXPLORE_VISUAL_PRESET, ...EXPLORE_VISUAL_TOPIC_PRESETS];
export const EXPLORE_VISUAL_VIEW_ENTRIES = [
  ...EXPLORE_VISUAL_PRESETS.map((preset) => ({
  viewKey: "knowledge-canvas" as const, presetKey: preset.key, type: "canvas" as const,
  kind: preset.kind, title: preset.title, priority: preset.priority, requiredForRelease: true,
  quickAccess: true, conclusion: preset.guide?.conclusion ?? null, reason: preset.reason,
  bookKeys: preset.key === "full-graph" ? EXPLORE_VISUAL_BOOK_KEYS : EXPLORE_VISUAL_BOOK_KEYS.slice(0, 2),
  nodeIds: Object.keys(preset.positions).sort(), nodeCount: Object.keys(preset.positions).length,
  relationTypes: preset.layoutEdgeIds.length > 0 ? ["complementary_combination"] as const : [] as const,
  })),
  {
    viewKey: "visual-method", presetKey: null, type: "method-chain" as const, kind: null,
    title: "从困境诊断到双方体面收场", priority: 5, requiredForRelease: true, quickAccess: false,
    conclusion: "先确认动力问题，再调整流程，最后让结果能够被双方解释。", reason: "把多本书的方法串成可执行路径。",
    bookKeys: EXPLORE_VISUAL_BOOK_KEYS.slice(0, 2), nodeIds: ["n_visual1", "n_visual2"], nodeCount: 2,
    relationTypes: ["complementary_combination"] as const,
  },
];

export async function registerExploreVisualFixtures(page: Page): Promise<void> {
  const collectionId = "019d3a40-0000-7000-8000-000000000029";
  await jsonRoute(page, "**/data/index.json", {
    schemaVersion: 1,
    collections: [{
      collectionId, routeKey: EXPLORE_VISUAL_ROUTE_KEY, name: "谈判与沟通书单",
      description: "比较九本谈判、冲突与高难度沟通读物在策略、利益、流程与对话结构上的互补方法。",
      books: EXPLORE_VISUAL_BOOK_KEYS.map((bookKey, index) => ({
        bookKey,
        title: EXPLORE_VISUAL_BOOK_TITLES[index]!,
        displayIndex: index + 1,
        colorToken: `book-${index + 1}`,
      })),
      bookCount: 9, presentationCount: EXPLORE_VISUAL_VIEW_ENTRIES.length, crossBookEdgeCount: 3, hasSkill: false,
    }],
  });
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/collection.json`, {
    ...E2_COLLECTION, id: collectionId, name: "谈判与沟通书单",
    description: "比较九本谈判、冲突与高难度沟通读物在策略、利益、流程与对话结构上的互补方法。",
    slug: "explore-visual", routeKey: EXPLORE_VISUAL_ROUTE_KEY, skillName: "explore-visual",
    skillBrowsePath: `dist/skills/${EXPLORE_VISUAL_ROUTE_KEY}`, bookKeys: EXPLORE_VISUAL_BOOK_KEYS,
  });
  for (const book of EXPLORE_VISUAL_BOOKS) await jsonRoute(page, `**/data/books/${book.key}.json`, book);
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/nodes.json`, EXPLORE_VISUAL_NODES);
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/edges.json`, EXPLORE_VISUAL_EDGES);
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/sources.json`, EXPLORE_VISUAL_SOURCES);
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/knowledge-canvas.json`, {
    ...E2_KNOWLEDGE_PRESENTATION, routeKey: EXPLORE_VISUAL_ROUTE_KEY, presets: EXPLORE_VISUAL_PRESETS,
  });
  await jsonRoute(page, `**/data/collections/${EXPLORE_VISUAL_ROUTE_KEY}/views/index.json`, {
    schemaVersion: 2, routeKey: EXPLORE_VISUAL_ROUTE_KEY,
    books: EXPLORE_VISUAL_BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })),
    totalNodeCount: EXPLORE_VISUAL_NODES.length, entries: EXPLORE_VISUAL_VIEW_ENTRIES,
  });
}

// Collection overview layout uses a dedicated nine-book fixture. It deliberately contains the
// complete overview projection (two authored themes per book and twelve authored relationships)
// while leaving runtime, Skill, and source requests untouched: this helper only intercepts the
// JSON documents needed by CollectionOverviewPage.
export const COLLECTION_OVERVIEW_ROUTE_KEY = "e2e-overview-nine--f00e31";
const COLLECTION_OVERVIEW_ID = "019d3a40-0000-7000-8000-000000000031";
const COLLECTION_OVERVIEW_BOOK_TITLES = [
  "优势谈判", "哈佛商学院谈判课", "原则谈判", "高难度对话", "谈判心理学",
  "国际商务谈判", "冲突调解实务", "组织协商", "非暴力沟通",
] as const;
const COLLECTION_OVERVIEW_BOOK_KEYS = COLLECTION_OVERVIEW_BOOK_TITLES.map((_, index) => `overview-book-${index + 1}`);
const COLLECTION_OVERVIEW_THEME_NAMES = [
  ["目标与准备", "开局与让步"], ["架构与流程", "同理与关系"], ["原则与判断", "行动与复盘"],
  ["对话安全", "冲突推进"], ["认知偏差", "决策修正"], ["文化差异", "跨境协作"],
  ["中立调解", "程序设计"], ["内部授权", "组织协商"], ["观察与需要", "非暴力表达"],
] as const;

const COLLECTION_OVERVIEW_THEMES = COLLECTION_OVERVIEW_BOOK_KEYS.flatMap((bookKey, bookIndex) =>
  COLLECTION_OVERVIEW_THEME_NAMES[bookIndex]!.map((title, themeIndex) => ({
    key: `overview-theme-${bookIndex + 1}-${themeIndex + 1}`,
    title,
    summary: `${COLLECTION_OVERVIEW_BOOK_TITLES[bookIndex]}的作者主题摘要：${title}把可观察的知识组织成可复用的判断线索。`,
    nodeIds: [`n_overview_${bookIndex + 1}_${themeIndex + 1}`],
    bookKey,
  })),
);

export const COLLECTION_OVERVIEW_BOOKS = COLLECTION_OVERVIEW_BOOK_KEYS.map((bookKey, bookIndex) =>
  e2Book(
    bookKey,
    bookIndex + 1,
    COLLECTION_OVERVIEW_BOOK_TITLES[bookIndex]!,
    [
      `n_overview_${bookIndex + 1}_1`,
      `n_overview_${bookIndex + 1}_2`,
    ],
    COLLECTION_OVERVIEW_THEMES
      .filter((theme) => theme.bookKey === bookKey)
      .map(({ bookKey: _bookKey, ...theme }) => theme),
  ),
);

export const COLLECTION_OVERVIEW_NODES = COLLECTION_OVERVIEW_BOOK_KEYS.flatMap((bookKey, bookIndex) => [
  {
    id: `n_overview_${bookIndex + 1}_1`,
    type: "method" as const,
    title: `${COLLECTION_OVERVIEW_THEME_NAMES[bookIndex]![0]}的核心方法`,
    summary: `${COLLECTION_OVERVIEW_BOOK_TITLES[bookIndex]}中关于${COLLECTION_OVERVIEW_THEME_NAMES[bookIndex]![0]}的知识点。`,
    bookKey,
    sourceKeys: [`${bookKey}/s1`],
    provenance: "author_explicit" as const,
    titleSource: "author_term" as const,
  },
  {
    id: `n_overview_${bookIndex + 1}_2`,
    type: "claim" as const,
    title: `${COLLECTION_OVERVIEW_THEME_NAMES[bookIndex]![1]}的关键判断`,
    summary: `${COLLECTION_OVERVIEW_BOOK_TITLES[bookIndex]}中关于${COLLECTION_OVERVIEW_THEME_NAMES[bookIndex]![1]}的知识点。`,
    bookKey,
    sourceKeys: [`${bookKey}/s2`],
    provenance: "author_implied" as const,
    titleSource: "curated_label" as const,
  },
]);

const COLLECTION_OVERVIEW_RELATION_TYPES = [
  "supports", "complementary_combination", "shared_domain", "different_levels",
  "multiple_perspectives", "knowledge_to_action", "convergent_conclusion", "diverges",
  "condition_limits", "different_methods_same_goal", "partial_overlap", "contradicts",
] as const;

export const COLLECTION_OVERVIEW_EDGES = COLLECTION_OVERVIEW_RELATION_TYPES.map((type, index) => {
  const fromBookIndex = index % COLLECTION_OVERVIEW_BOOK_KEYS.length;
  const toBookIndex = (fromBookIndex + 1) % COLLECTION_OVERVIEW_BOOK_KEYS.length;
  const fromNodeIndex = (index + 1) % 2 + 1;
  const toNodeIndex = Math.floor(index / 2) % 2 + 1;
  const fromBookKey = COLLECTION_OVERVIEW_BOOK_KEYS[fromBookIndex]!;
  const toBookKey = COLLECTION_OVERVIEW_BOOK_KEYS[toBookIndex]!;
  return {
    id: `e_overview_${index + 1}`,
    from: `n_overview_${fromBookIndex + 1}_${fromNodeIndex}`,
    to: `n_overview_${toBookIndex + 1}_${toNodeIndex}`,
    type,
    explanation: `${COLLECTION_OVERVIEW_BOOK_TITLES[fromBookIndex]}与${COLLECTION_OVERVIEW_BOOK_TITLES[toBookIndex]}在这一点上形成可追溯的跨书关系。`,
    evidenceSourceKeys: [`${fromBookKey}/s1`, `${toBookKey}/s1`],
    provenance: "agent_curated" as const,
    crossBook: true,
  };
});

export const COLLECTION_OVERVIEW = {
  schemaVersion: 2 as const,
  routeKey: COLLECTION_OVERVIEW_ROUTE_KEY,
  themeCoverage: COLLECTION_OVERVIEW_THEMES.map(({ bookKey, key, title, summary, nodeIds }) => ({
    bookKey, key, title, summary, nodeCount: nodeIds.length, nodeIds,
  })),
  connections: COLLECTION_OVERVIEW_EDGES.map((edge, index) => {
    const fromBookIndex = index % COLLECTION_OVERVIEW_BOOK_KEYS.length;
    const toBookIndex = (fromBookIndex + 1) % COLLECTION_OVERVIEW_BOOK_KEYS.length;
    return {
      connectionKey: `overview-relationship-${index + 1}`,
      edgeId: edge.id,
      title: `编辑关系 ${index + 1}：${COLLECTION_OVERVIEW_THEME_NAMES[fromBookIndex]![0]}与${COLLECTION_OVERVIEW_THEME_NAMES[toBookIndex]![1]}`,
      type: edge.type,
      explanation: edge.explanation,
      bookKeys: [COLLECTION_OVERVIEW_BOOK_KEYS[fromBookIndex]!, COLLECTION_OVERVIEW_BOOK_KEYS[toBookIndex]!],
      nodeIds: [edge.from, edge.to],
      target: index === COLLECTION_OVERVIEW_EDGES.length - 1
        ? null
        : { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: `overview-path-${index + 1}` },
    };
  }),
  recommendedConnectionKeys: ["overview-relationship-12", "overview-relationship-1"],
};

export async function registerCollectionOverviewFixtures(page: Page): Promise<void> {
  await jsonRoute(page, "**/data/index.json", {
    schemaVersion: 1,
    collections: [{
      collectionId: COLLECTION_OVERVIEW_ID,
      routeKey: COLLECTION_OVERVIEW_ROUTE_KEY,
      name: "谈判与沟通书单",
      description: "九本书的编辑式概览夹具。",
      books: COLLECTION_OVERVIEW_BOOKS.map((book) => ({
        bookKey: book.key,
        title: book.title,
        displayIndex: book.displayIndex,
        colorToken: book.colorToken,
      })),
      bookCount: COLLECTION_OVERVIEW_BOOKS.length,
      presentationCount: 0,
      crossBookEdgeCount: COLLECTION_OVERVIEW_EDGES.length,
      hasSkill: false,
    }],
  });
  await jsonRoute(page, `**/data/collections/${COLLECTION_OVERVIEW_ROUTE_KEY}/collection.json`, {
    id: COLLECTION_OVERVIEW_ID,
    name: "谈判与沟通书单",
    description: "九本书的编辑式概览夹具。",
    slug: "e2e-overview-nine",
    routeKey: COLLECTION_OVERVIEW_ROUTE_KEY,
    contentLocale: "zh-CN",
    skillName: "e2e-overview-nine",
    skillBrowsePath: `dist/skills/${COLLECTION_OVERVIEW_ROUTE_KEY}`,
    bookKeys: COLLECTION_OVERVIEW_BOOK_KEYS,
    defaultCanvasPresetKey: "full-graph",
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
  });
  for (const book of COLLECTION_OVERVIEW_BOOKS) {
    await jsonRoute(page, `**/data/books/${book.key}.json`, book);
  }
  await jsonRoute(page, `**/data/collections/${COLLECTION_OVERVIEW_ROUTE_KEY}/nodes.json`, COLLECTION_OVERVIEW_NODES);
  await jsonRoute(page, `**/data/collections/${COLLECTION_OVERVIEW_ROUTE_KEY}/edges.json`, COLLECTION_OVERVIEW_EDGES);
  await jsonRoute(page, `**/data/collections/${COLLECTION_OVERVIEW_ROUTE_KEY}/views/overview.json`, COLLECTION_OVERVIEW);
}

// ---------------------------------------------------------------------------
// Task 8 reading-surface fixture: a valid two-book portable runtime with a rich
// single-book map. It deliberately keeps the development layout fixture separate
// from the older Gate fixtures so their contracts remain independently useful.
// ---------------------------------------------------------------------------
export const BOOK_MAP_ROUTE_KEY = "e2e-book-map--f00e2c";
export const BOOK_MAP_BOOK_A = "map-book-a";
export const BOOK_MAP_BOOK_B = "map-book-b";
const BOOK_MAP_FINGERPRINT_A = "lsrc_mapbooka";
const BOOK_MAP_FINGERPRINT_B = "lsrc_mapbookb";
const BOOK_MAP_A_S1 = `${BOOK_MAP_BOOK_A}/s1`;
const BOOK_MAP_A_S2 = `${BOOK_MAP_BOOK_A}/s2`;
const BOOK_MAP_A_S3 = `${BOOK_MAP_BOOK_A}/s3`;
const BOOK_MAP_A_S4 = `${BOOK_MAP_BOOK_A}/s4`;
const BOOK_MAP_B_S1 = `${BOOK_MAP_BOOK_B}/s1`;

const BOOK_MAP_ID = "019d3a60-0000-7000-8000-000000000001";

export const BOOK_MAP_COLLECTION = {
  id: BOOK_MAP_ID,
  name: "E2E 单书地图阅读夹具",
  description: "用于验证章节阅读、证据定位与节点详情布局的 portable runtime。",
  slug: "e2e-book-map",
  routeKey: BOOK_MAP_ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "e2e-book-map",
  skillBrowsePath: `dist/skills/${BOOK_MAP_ROUTE_KEY}`,
  bookKeys: [BOOK_MAP_BOOK_A, BOOK_MAP_BOOK_B],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

function bookMapCanvasGroups(bookKey: string, title: string, nodeIds: readonly string[]) {
  return [
    { id: `${bookKey}-container`, key: `${bookKey}-container`, bookKey, parentGroupId: null, title, order: bookKey === BOOK_MAP_BOOK_A ? 1 : 2, kind: "book" as const, placement: null, nodeIds: [] },
    { id: `${bookKey}-theme`, key: `${bookKey}-theme`, bookKey, parentGroupId: `${bookKey}-container`, title: "主题阅读", order: 1, kind: "semantic" as const, placement: null, nodeIds: [...nodeIds] },
  ];
}

function bookMapFullGraphGroups() {
  return [
    { id: `${BOOK_MAP_BOOK_A}-container`, key: `${BOOK_MAP_BOOK_A}-container`, bookKey: BOOK_MAP_BOOK_A, parentGroupId: null, title: "地图阅读示例书", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: `${BOOK_MAP_BOOK_A}-theme-a`, key: "theme-a", bookKey: BOOK_MAP_BOOK_A, parentGroupId: `${BOOK_MAP_BOOK_A}-container`, title: "识别与排序", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_map2", "n_map3"] },
    { id: `${BOOK_MAP_BOOK_A}-theme-b`, key: "theme-b", bookKey: BOOK_MAP_BOOK_A, parentGroupId: `${BOOK_MAP_BOOK_A}-container`, title: "条件与推进", order: 2, kind: "semantic" as const, placement: null, nodeIds: ["n_map1"] },
    { id: `${BOOK_MAP_BOOK_A}-theme-c`, key: "theme-c", bookKey: BOOK_MAP_BOOK_A, parentGroupId: `${BOOK_MAP_BOOK_A}-container`, title: "行动准备", order: 3, kind: "semantic" as const, placement: null, nodeIds: ["n_map4"] },
    { id: `${BOOK_MAP_BOOK_B}-container`, key: `${BOOK_MAP_BOOK_B}-container`, bookKey: BOOK_MAP_BOOK_B, parentGroupId: null, title: "关系对照示例书", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
    { id: `${BOOK_MAP_BOOK_B}-theme`, key: "theme-b-side", bookKey: BOOK_MAP_BOOK_B, parentGroupId: `${BOOK_MAP_BOOK_B}-container`, title: "对照视角", order: 1, kind: "semantic" as const, placement: null, nodeIds: ["n_mapb1"] },
  ];
}

export const BOOK_MAP_BOOKS = [
  {
    schemaVersion: 3,
    key: BOOK_MAP_BOOK_A,
    displayIndex: 1,
    title: "地图阅读示例书",
    fullTitle: "地图阅读示例书完整书名",
    author: "Fixture Author A",
    language: "zh-CN",
    focusSummary: "从章节证据出发，逐步阅读主题与知识点。",
    colorToken: "book-1",
    localSourceFingerprint: BOOK_MAP_FINGERPRINT_A,
    outline: [
      { chapterKey: "ch01", title: "第一章：识别问题", order: 1, digestPath: "books/map-book-a/chapter-digests/ch01.json", digestState: "ready" as const },
      { chapterKey: "ch02", title: "第二章：建立条件", order: 2, digestPath: null, digestState: "unavailable" as const },
      { chapterKey: "ch03", title: "第三章：推进实践", order: 3, digestPath: "books/map-book-a/chapter-digests/ch03.json", digestState: "ready" as const },
    ],
    themes: [
      { key: "theme-a", title: "识别与排序", summary: "先把问题拆成可观察、可排序的知识点。", nodeIds: ["n_map2", "n_map3"] },
      { key: "theme-b", title: "条件与推进", summary: "同一个方法跨越章节，连接判断与实践。", nodeIds: ["n_map1"] },
      { key: "theme-c", title: "行动准备", summary: "在条件具备时形成下一步行动。", nodeIds: ["n_map4"] },
    ],
    nodeIds: ["n_map1", "n_map2", "n_map3", "n_map4"],
    internalEdgeIds: ["e_map_internal"],
    canvas: {
      layout: "containers" as const,
      groups: bookMapCanvasGroups(BOOK_MAP_BOOK_A, "地图阅读示例书", ["n_map1", "n_map2", "n_map3", "n_map4"]),
      positions: { n_map1: { x: 0, y: 0 }, n_map2: { x: 0, y: 180 }, n_map3: { x: 0, y: 360 }, n_map4: { x: 0, y: 540 } },
      edgeIds: ["e_map_internal"],
    },
  },
  {
    schemaVersion: 3,
    key: BOOK_MAP_BOOK_B,
    displayIndex: 2,
    title: "关系对照示例书",
    fullTitle: "关系对照示例书完整书名",
    author: "Fixture Author B",
    language: "zh-CN",
    focusSummary: "提供跨书关系的另一端，用于验证 exact panorama 链接。",
    colorToken: "book-2",
    localSourceFingerprint: BOOK_MAP_FINGERPRINT_B,
    outline: [{ chapterKey: "ch01", title: "第一章：对照视角", order: 1, digestPath: null, digestState: "unavailable" as const }],
    themes: [{ key: "theme-b-side", title: "对照视角", summary: "另一端的可验证知识点。", nodeIds: ["n_mapb1"] }],
    nodeIds: ["n_mapb1"],
    internalEdgeIds: [],
    canvas: {
      layout: "containers" as const,
      groups: bookMapCanvasGroups(BOOK_MAP_BOOK_B, "关系对照示例书", ["n_mapb1"]),
      positions: { n_mapb1: { x: 0, y: 0 } },
      edgeIds: [],
    },
  },
] as const;

export const BOOK_MAP_NODES = [
  { id: "n_map1", type: "method" as const, title: "建立推进条件", summary: "先识别条件，再把同一方法带入后续实践。", bookKey: BOOK_MAP_BOOK_A, sourceKeys: [BOOK_MAP_A_S1, BOOK_MAP_A_S3], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_map2", type: "claim" as const, title: "先拆分问题", summary: "把复杂问题拆成可以逐项处理的部分。", bookKey: BOOK_MAP_BOOK_A, sourceKeys: [BOOK_MAP_A_S2], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_map3", type: "claim" as const, title: "按优先级排序", summary: "多个问题需要先按影响与紧迫度排序。", bookKey: BOOK_MAP_BOOK_A, sourceKeys: [BOOK_MAP_A_S2], provenance: "author_implied" as const, titleSource: "curated_label" as const },
  { id: "n_map4", type: "method" as const, title: "准备下一步行动", summary: "当条件具备时，形成可执行的下一步。", bookKey: BOOK_MAP_BOOK_A, sourceKeys: [BOOK_MAP_A_S4], provenance: "author_explicit" as const, titleSource: "author_term" as const },
  { id: "n_mapb1", type: "claim" as const, title: "从对照视角确认条件", summary: "另一种视角为推进条件提供交叉验证。", bookKey: BOOK_MAP_BOOK_B, sourceKeys: [BOOK_MAP_B_S1], provenance: "author_implied" as const, titleSource: "curated_label" as const },
];

export const BOOK_MAP_EDGES = [
  { id: "e_map_cross", from: "n_map1", to: "n_mapb1", type: "supports" as const, explanation: "两个视角共同支持先建立推进条件再行动。", evidenceSourceKeys: [BOOK_MAP_A_S1, BOOK_MAP_B_S1], provenance: "agent_curated" as const, crossBook: true },
  { id: "e_map_internal", from: "n_map2", to: "n_map3", type: "followed_by" as const, explanation: "拆分问题之后，再按优先级排序。", evidenceSourceKeys: [BOOK_MAP_A_S2], provenance: "agent_curated" as const, crossBook: false },
];

export const BOOK_MAP_SOURCES = [
  { key: BOOK_MAP_A_S1, bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch01", anchorIds: ["pa_map01"], quote: "先建立推进条件，再进入行动。", display: { chapterLabel: "第一章：识别问题", paragraphStart: 2, paragraphEnd: 2, physicalLocation: null }, referencedByNodeIds: ["n_map1"] },
  { key: BOOK_MAP_A_S2, bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch02", anchorIds: ["pa_map02", "pa_map02b"], quote: "把复杂问题拆分并排序。", display: { chapterLabel: "第二章：建立条件", paragraphStart: 4, paragraphEnd: 5, physicalLocation: null }, referencedByNodeIds: ["n_map2", "n_map3"] },
  { key: BOOK_MAP_A_S3, bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch03", anchorIds: ["pa_map03"], quote: "在实践中继续检验推进条件。", display: { chapterLabel: "第三章：推进实践", paragraphStart: 3, paragraphEnd: 3, physicalLocation: null }, referencedByNodeIds: ["n_map1"] },
  { key: BOOK_MAP_A_S4, bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch03", anchorIds: ["pa_map04"], quote: "准备下一步行动。", display: { chapterLabel: "第三章：推进实践", paragraphStart: 6, paragraphEnd: 6, physicalLocation: null }, referencedByNodeIds: ["n_map4"] },
  { key: BOOK_MAP_B_S1, bookKey: BOOK_MAP_BOOK_B, chapterKey: "ch01", anchorIds: ["pa_mapb01"], quote: "从对照视角确认条件。", display: { chapterLabel: "第一章：对照视角", paragraphStart: 2, paragraphEnd: 2, physicalLocation: null }, referencedByNodeIds: ["n_mapb1"] },
];

const BOOK_MAP_GUIDE = {
  summary: "沿着主题阅读建立推进条件。",
  conclusion: "先识别，再排序，最后进入行动。",
  steps: [{ key: "read-conditions", title: "阅读推进条件", explanation: "从章节证据观察条件如何形成。", why: "条件清晰后才能选择行动。", how: ["阅读章节摘要", "查看来源位置"], nodeIds: ["n_map1", "n_map2", "n_map3", "n_map4"], edgeIds: ["e_map_internal"], sourceKeys: [BOOK_MAP_A_S1, BOOK_MAP_A_S2] }],
  conditions: [{ text: "问题已经被拆分为可处理的部分。", sourceKeys: [BOOK_MAP_A_S2] }],
  limitations: [{ text: "这是用于开发验证的有限示例。", sourceKeys: [BOOK_MAP_A_S3] }],
};

function bookMapPreset(key: "full-graph" | "guided-reading", authored: boolean) {
  const nodeIds = authored ? ["n_map1", "n_map2", "n_map3", "n_map4"] : ["n_map1", "n_map2", "n_map3", "n_map4", "n_mapb1"];
  const groups = authored
    ? bookMapCanvasGroups(BOOK_MAP_BOOK_A, "地图阅读示例书", nodeIds)
    : bookMapFullGraphGroups();
  return {
    key,
    kind: authored ? "common-question" as const : "full-graph" as const,
    title: authored ? "推进条件导读" : "完整全景",
    reason: authored ? "从条件到行动的主题阅读。" : "展示完整关系。",
    priority: authored ? 1 : 0,
    requiredForRelease: true,
    ...(authored ? { subject: "如何让行动真正推进？" } : {}),
    groups,
    focusNodeIds: authored ? ["n_map1"] : [],
    highlightEdgeIds: authored ? ["e_map_internal"] : ["e_map_cross"],
    layoutEdgeIds: authored ? ["e_map_internal"] : ["e_map_cross", "e_map_internal"],
    supportLinks: [],
    positions: Object.fromEntries(nodeIds.map((nodeId, index) => [nodeId, { x: (index % 2) * 420, y: Math.floor(index / 2) * 220 }])),
    fitNodeIds: nodeIds,
    fitPadding: 48,
    dimNonFocus: authored,
    quickAccess: true,
    guide: authored ? BOOK_MAP_GUIDE : null,
  };
}

export const BOOK_MAP_KNOWLEDGE_PRESENTATION = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas" as const,
  routeKey: BOOK_MAP_ROUTE_KEY,
  layoutFingerprint: "lay_mapbook",
  presets: [bookMapPreset("full-graph", false), bookMapPreset("guided-reading", true)],
};

export const BOOK_MAP_VIEW_INDEX = {
  schemaVersion: 2,
  routeKey: BOOK_MAP_ROUTE_KEY,
  books: BOOK_MAP_BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex })),
  totalNodeCount: BOOK_MAP_NODES.length,
  entries: [
    {
      viewKey: "knowledge-canvas" as const, presetKey: "full-graph", type: "canvas" as const, kind: "full-graph" as const,
      title: "完整全景", priority: 0, requiredForRelease: true, quickAccess: true, conclusion: null,
      reason: "展示完整关系。", bookKeys: [BOOK_MAP_BOOK_A, BOOK_MAP_BOOK_B], nodeIds: ["n_map1", "n_map2", "n_map3", "n_map4", "n_mapb1"], nodeCount: 5, relationTypes: ["followed_by", "supports"] as const,
    },
    {
      viewKey: "knowledge-canvas" as const, presetKey: "guided-reading", type: "canvas" as const, kind: "common-question" as const,
      title: "推进条件导读", priority: 1, requiredForRelease: true, quickAccess: true, conclusion: BOOK_MAP_GUIDE.conclusion,
      reason: "从条件到行动的主题阅读。", bookKeys: [BOOK_MAP_BOOK_A], nodeIds: ["n_map1", "n_map2", "n_map3", "n_map4"], nodeCount: 4, relationTypes: ["followed_by"] as const,
    },
  ],
};

export const BOOK_MAP_OVERVIEW = {
  schemaVersion: 2,
  routeKey: BOOK_MAP_ROUTE_KEY,
  themeCoverage: [
    ...BOOK_MAP_BOOKS[0]!.themes.map((theme) => ({ bookKey: BOOK_MAP_BOOK_A, ...theme, nodeCount: theme.nodeIds.length })),
    ...BOOK_MAP_BOOKS[1]!.themes.map((theme) => ({ bookKey: BOOK_MAP_BOOK_B, ...theme, nodeCount: theme.nodeIds.length })),
  ],
  connections: [{ connectionKey: "map-connection", edgeId: "e_map_cross", title: "推进条件的跨书印证", type: "supports" as const, explanation: "两个视角共同支持先建立推进条件。", bookKeys: [BOOK_MAP_BOOK_A, BOOK_MAP_BOOK_B], nodeIds: ["n_map1", "n_mapb1"], target: { type: "canvas" as const, viewKey: "knowledge-canvas" as const, presetKey: "full-graph" } }],
  recommendedConnectionKeys: ["map-connection"],
};

export const BOOK_MAP_DIGEST_CH01 = {
  schemaVersion: 1,
  bookKey: BOOK_MAP_BOOK_A,
  chapterKey: "ch01",
  summary: { text: "第一章开始建立推进条件。", sourceKeys: [BOOK_MAP_A_S1] },
  concepts: [{ key: "map-concept", term: "推进条件", definition: "把问题变成可处理的部分。", sourceKeys: [BOOK_MAP_A_S1], promotedNodeIds: ["n_map1"] }],
  methods: [], mechanisms: [], conditions: [], limitations: [],
};
export const BOOK_MAP_DIGEST_CH03 = {
  schemaVersion: 1,
  bookKey: BOOK_MAP_BOOK_A,
  chapterKey: "ch03",
  summary: { text: "第三章把条件带入实践。", sourceKeys: [BOOK_MAP_A_S3] },
  concepts: [], methods: [{ key: "map-method", title: "检验推进条件", whenToUse: "进入实践时。", how: ["观察条件", "调整行动"], whyItWorks: "实践会检验条件是否充分。", sourceKeys: [BOOK_MAP_A_S3], limitations: [], promotedNodeIds: ["n_map1"] }], mechanisms: [], conditions: [], limitations: [],
};

const BOOK_MAP_LOCAL_ROOT_INDEX = { books: BOOK_MAP_BOOKS.map((book) => ({ bookKey: book.key, path: `books/${book.key}/index.json` })) };
const BOOK_MAP_LOCAL_BOOK_INDEXES = Object.fromEntries(BOOK_MAP_BOOKS.map((book) => [book.key, {
  bookKey: book.key,
  localSourceFingerprint: book.key === BOOK_MAP_BOOK_A ? BOOK_MAP_FINGERPRINT_A : BOOK_MAP_FINGERPRINT_B,
  chapters: book.outline.map((chapter) => ({ chapterKey: chapter.chapterKey, title: chapter.title, path: `chapters/${chapter.chapterKey}.json`, sha256: `sha256:${"b".repeat(64)}` })),
}]));
const BOOK_MAP_LOCAL_CHAPTERS = {
  ch01: { bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch01", title: "第一章：识别问题", paragraphs: [{ anchorId: "pa_map01", order: 2, text: "先建立推进条件，再进入行动。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }] },
  ch02: { bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch02", title: "第二章：建立条件", paragraphs: [{ anchorId: "pa_map02", order: 4, text: "把复杂问题拆分并排序。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }, { anchorId: "pa_map02b", order: 5, text: "把复杂问题按优先级继续整理。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }] },
  ch03: { bookKey: BOOK_MAP_BOOK_A, chapterKey: "ch03", title: "第三章：推进实践", paragraphs: [{ anchorId: "pa_map03", order: 3, text: "在实践中继续检验推进条件。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }, { anchorId: "pa_map04", order: 6, text: "准备下一步行动。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }] },
  bookBCh01: { bookKey: BOOK_MAP_BOOK_B, chapterKey: "ch01", title: "第一章：对照视角", paragraphs: [{ anchorId: "pa_mapb01", order: 2, text: "从对照视角确认条件。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }] },
};

export async function registerBookMapRuntimeFixtures(page: Page): Promise<void> {
  await jsonRoute(page, "**/data/index.json", {
    schemaVersion: 1,
    collections: [{ collectionId: BOOK_MAP_ID, routeKey: BOOK_MAP_ROUTE_KEY, name: BOOK_MAP_COLLECTION.name, description: BOOK_MAP_COLLECTION.description, books: BOOK_MAP_BOOKS.map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex, colorToken: book.colorToken })), bookCount: 2, presentationCount: 2, crossBookEdgeCount: 1, hasSkill: false }],
  });
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/collection.json`, BOOK_MAP_COLLECTION);
  for (const book of BOOK_MAP_BOOKS) await jsonRoute(page, `**/data/books/${book.key}.json`, book);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/nodes.json`, BOOK_MAP_NODES);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/edges.json`, BOOK_MAP_EDGES);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/sources.json`, BOOK_MAP_SOURCES);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/knowledge-canvas.json`, BOOK_MAP_KNOWLEDGE_PRESENTATION);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/views/index.json`, BOOK_MAP_VIEW_INDEX);
  await jsonRoute(page, `**/data/collections/${BOOK_MAP_ROUTE_KEY}/views/overview.json`, BOOK_MAP_OVERVIEW);
  await jsonRoute(page, `**/data/books/${BOOK_MAP_BOOK_A}/chapter-digests/ch01.json`, BOOK_MAP_DIGEST_CH01);
  await jsonRoute(page, `**/data/books/${BOOK_MAP_BOOK_A}/chapter-digests/ch03.json`, BOOK_MAP_DIGEST_CH03);
  await jsonRoute(page, "**/local-sources/index.json", BOOK_MAP_LOCAL_ROOT_INDEX);
  for (const book of BOOK_MAP_BOOKS) {
    await jsonRoute(page, `**/local-sources/books/${book.key}/index.json`, BOOK_MAP_LOCAL_BOOK_INDEXES[book.key]);
  }
  await jsonRoute(page, `**/local-sources/books/${BOOK_MAP_BOOK_A}/chapters/ch01.json`, BOOK_MAP_LOCAL_CHAPTERS.ch01);
  await jsonRoute(page, `**/local-sources/books/${BOOK_MAP_BOOK_A}/chapters/ch02.json`, BOOK_MAP_LOCAL_CHAPTERS.ch02);
  await jsonRoute(page, `**/local-sources/books/${BOOK_MAP_BOOK_A}/chapters/ch03.json`, BOOK_MAP_LOCAL_CHAPTERS.ch03);
  await jsonRoute(page, `**/local-sources/books/${BOOK_MAP_BOOK_B}/chapters/ch01.json`, BOOK_MAP_LOCAL_CHAPTERS.bookBCh01);
}

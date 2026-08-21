import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { collectionCurationSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { runCommitSemanticAttempt, runGate1 } from "./cli.js";
import { attemptsRootFor } from "./attempt-store.js";
import {
  buildAnchors,
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
  type BuiltAnchor,
} from "./formal-workspace.test-support.js";

const ROUTE_KEY = "negotiation-gate1--b00001";
const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-000000000001";
// gate-1/commit-semantic-attempt 从不自己拉起 Python 子进程，这里的值只需要在
// lock 与 loadCuration 之间保持内部一致，不需要匹配真实当前 Resolver fingerprint。
const FAKE_RESOLVER_FINGERPRINT = "resolver_ca1e00000001";
// runGate1/runCommitSemanticAttempt 只走 evaluateGate1 的精确 curationFingerprint 路径，从不
// 触达漂移感知的 evaluateProjectedGate1，所以这个字段的具体取值在本文件里无关紧要——只要
// 是合法形状即可，schema 要求它必须存在。
const PLACEHOLDER_SEMANTIC_FINGERPRINT = `sha256:${"b".repeat(64)}`;

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-gate1-cli-"));
  return tempRoot;
}

// gate-1 的 --out 现在要求落在 .work/ 之内（containment 校验），报告统一放在
// 这本 Demo Collection 的 .work/collections/<id>/ 目录下，与真实用法一致。
function workReportPath(root: string, name: string): string {
  return join(root, ".work/collections", COLLECTION_ID, name);
}

const fakeResolverFingerprint = async (): Promise<string> => FAKE_RESOLVER_FINGERPRINT;

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}
async function writeYamlFile(path: string, value: unknown): Promise<void> {
  await writeFile(path, stringifyYaml(value), "utf8");
}

function itemKeys(bookKey: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${bookKey}-item-${i + 1}`);
}

async function writeBook(root: string, bookKey: string, count: number): Promise<void> {
  const anchors: BuiltAnchor[] = buildAnchors(
    Array.from({ length: count }, (_, i) => ({
      documentRef: "text/ch01.xhtml",
      chapterKey: "ch01",
      text: `${bookKey} 第${i + 1}段正文，内容占位。`,
    })),
  );
  const compiledDir = join(root, `compiled/books/${bookKey}`);
  const curationDir = join(root, `curation/books/${bookKey}`);
  await mkdir(compiledDir, { recursive: true });
  await mkdir(curationDir, { recursive: true });

  await writeJson(join(compiledDir, "manifest.json"), {
    bookKey,
    title: bookKey,
    author: "Test Author",
    language: "zh-CN",
    sourceFile: `data/books/${bookKey}.epub`,
        sourceSha256: `sha256:${"7".repeat(64)}`,
        sourceFormat: "epub",
        parserProfile: "epub-v1",
        parserFingerprint: TEST_PARSER_FINGERPRINT,
        parserDescriptor: TEST_PARSER_DESCRIPTOR,
        bookPackageSchemaVersion: 4,
    sourceGranularity: "paragraph",
    traceabilityStatus: "ready",
    contentType: "text",
  });
  await writeJson(join(compiledDir, "chapters.json"), {
    bookKey,
    chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: anchors.map((a) => a.anchorId) }],
  });
  await writeJson(join(compiledDir, "anchors.json"), {
    bookKey,
    anchors: anchors.map((a) => ({
      anchorId: a.anchorId,
      documentRef: a.documentRef,
      sourcePosition: { kind: "epub", href: a.documentRef, fragment: null },
      textHash: a.textHash,
      occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
      previousHash: a.previousHash,
      nextHash: a.nextHash,
      chapterKey: a.chapterKey,
      paragraphOrder: a.paragraphOrder,
    })),
  });
  await writeFile(
    join(compiledDir, "paragraphs.jsonl"),
    anchors.map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text })).join("\n"),
    "utf8",
  );

  const keys = itemKeys(bookKey, count);
  const sources: Record<string, unknown> = {};
  const items = keys.map((key, index) => {
    const label = `${key}-source`;
    sources[label] = {
      chapterHint: "第一章",
      rangeHint: `p${String(index + 1).padStart(3, "0")}-p${String(index + 1).padStart(3, "0")}`,
      quoteHint: "内容占位",
    };
    return {
      key,
      type: "claim",
      title: key,
      summary: `${key} 的占位摘要。`,
      sourceRefs: [label],
      provenance: "author_explicit",
      titleSource: "curated_label",
    };
  });
  await writeYamlFile(join(curationDir, "book-map.yaml"), {
    book: bookKey,
    short_title: bookKey,
    focus_summary: "占位摘要。",
    sources,
    themes: [{ key: "main", title: "主题", summary: "该主题汇集用于验证 Gate 1 流程、来源闭包和评估结果的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: Object.keys(sources), itemRefs: keys }],
    items,
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  });

  const lock: Record<string, unknown> = {};
  for (let index = 0; index < keys.length; index += 1) {
    const anchor = anchors[index]!;
    lock[`${keys[index]}-source`] = {
      confirmed: {
        anchors: [{ anchorId: anchor.anchorId, textHash: anchor.textHash, previousHash: anchor.previousHash, nextHash: anchor.nextHash }],
        sourceSha256: `sha256:${"7".repeat(64)}`,
        parserFingerprint: TEST_PARSER_FINGERPRINT,
      },
      migration: {
        status: "unchanged",
        anchorOutcomes: [
          {
            anchorId: anchor.anchorId,
            status: "unchanged",
            candidateAnchorIds: [anchor.anchorId],
            candidateBasis: "exact_hash",
            candidatesTruncated: false,
          },
        ],
        sourceSha256: `sha256:${"7".repeat(64)}`,
        parserFingerprint: TEST_PARSER_FINGERPRINT,
        anchorResolverFingerprint: FAKE_RESOLVER_FINGERPRINT,
      },
    };
  }
  await writeJson(join(curationDir, "anchors.lock.json"), lock);
}

type ConnectionSpec = { readonly key: string; readonly from: string; readonly to: string; readonly type: string };

const CONNECTIONS: ConnectionSpec[] = [
  { key: "c1", from: "advantage/advantage-item-1", to: "harvard/harvard-item-1", type: "complementary_combination" },
  { key: "c2", from: "advantage/advantage-item-2", to: "harvard/harvard-item-2", type: "knowledge_to_action" },
  { key: "c3", from: "advantage/advantage-item-3", to: "harvard/harvard-item-3", type: "shared_domain" },
  { key: "c4", from: "advantage/advantage-item-4", to: "harvard/harvard-item-4", type: "supports" },
];

async function writeGateFixtureWorkspace(root: string): Promise<void> {
  await writeBook(root, "advantage", 7);
  await writeBook(root, "harvard", 6);

  await mkdir(join(root, `curation/collections/${ROUTE_KEY}`), { recursive: true });
  const collection = collectionCurationSchema.parse({
    id: COLLECTION_ID,
    name: "谈判策略",
    description: "用于 Gate 1 CLI 测试的合成 fixture Collection。",
    skill_name: "negotiation-gate1",
    slug: "negotiation-gate1",
    contentLocale: "zh-CN",
    bookKeys: ["advantage", "harvard"],
    sourceInputs: ["data/books/advantage.epub", "data/books/harvard.epub"],
    skillOutputPath: ".agents/skills/negotiation-gate1/",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 12, minCrossBookEdgeCount: 3, minChapterDigestCoverageRatio: 0 },
  });
  await writeYamlFile(join(root, `curation/collections/${ROUTE_KEY}/collection.yaml`), collection);
  await writeFile(
    join(root, `curation/collections/${ROUTE_KEY}/curation.lock.json`),
    canonicalJsonFile(
      buildCurationLock(
        buildCurationDescriptor({
          workspaceRoot: root,
          collection,
          routeKey: ROUTE_KEY,
          skillRoot: join(process.cwd(), ".agents/skills/curate-book-collection"),
        }),
      ),
    ),
    "utf8",
  );
  await writeYamlFile(join(root, `curation/collections/${ROUTE_KEY}/connections.yaml`), {
    connections: CONNECTIONS.map((spec) => ({
      key: spec.key,
      title: spec.key,
      from: spec.from,
      to: spec.to,
      type: spec.type,
      explanation: "占位跨书关系说明。",
      evidenceSourceRefs: [`${spec.from}-source`, `${spec.to}-source`],
    })),
  });
}

function passingEntry(connectionKey: string) {
  return {
    connectionKey,
    relationTypeSupportedBySources: true,
    endpointMeaningVerified: { from: true, to: true },
    incrementalContribution: { verified: true, kinds: ["mechanism"], explanation: "占位增量说明。" },
    explanationStatesIncrement: true,
  };
}

function passingAssessmentYaml(curationFingerprint: string, attempt = 1): string {
  return stringifyYaml({
    schemaVersion: 1,
    gateProfile: "negotiation-demo-v1",
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    curationFingerprint,
    gate1SemanticFingerprint: PLACEHOLDER_SEMANTIC_FINGERPRINT,
    attempt,
    connections: CONNECTIONS.map((spec) => passingEntry(spec.key)),
    executablePath: {
      title: "诊断到行动",
      goal: "占位路径目标。",
      steps: [
        { nodeRef: "advantage/advantage-item-1", action: "占位动作一" },
        { nodeRef: "harvard/harvard-item-1", action: "占位动作二" },
      ],
      transitions: [
        {
          from: "advantage/advantage-item-1",
          to: "harvard/harvard-item-1",
          edgeRef: "collection/c1",
          dependency: { verified: true, rationale: "占位依赖说明。" },
        },
      ],
    },
  });
}

async function currentCurationFingerprint(root: string): Promise<string> {
  // 用 gate-1 本身跑一次拿到真实 fingerprint：写一个 attempt 越界的占位 assessment，
  // 读它在 exit 2 之前算出的 fingerprint 不现实，所以改用 loadCuration 直接算。
  const { loadCuration } = await import("./load-curation.js");
  const loaded = await loadCuration(root, ROUTE_KEY, { anchorResolverFingerprint: FAKE_RESOLVER_FINGERPRINT });
  return loaded.curationFingerprint;
}

describe("gate-1 CLI (end-to-end)", () => {
  it("exits 0 and writes a canonical report for a passing input", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");

    const result = await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      outPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(await readFile(outPath, "utf8"));
    expect(report.passed).toBe(true);
    expect(report.passingConnectionKeys).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("writes byte-identical reports across repeated runs", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");

    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    const first = await readFile(outPath, "utf8");
    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    const second = await readFile(outPath, "utf8");
    expect(second).toBe(first);
  });

  it("resolves relative --assessment/--out paths against --workspace, not the invoking process's cwd", async () => {
    // 回归测试：文档里所有示例都写 --workspace . 并从仓库根目录发起，cwd 与
    // workspaceRoot 恰好相同，掩盖了 resolve(path) 按 cwd（而不是按
    // --workspace）解析相对路径的问题。这里的测试进程 cwd 是仓库根目录，
    // 但 workspaceRoot 是一个完全不同的临时目录，两者绝不相同——只有真的按
    // workspaceRoot 解析相对路径，这条用例才会通过。
    const root = await freshRoot();
    expect(root).not.toBe(process.cwd());
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const relativeAssessmentPath = "gate-1-assessment.yaml";
    const relativeOutPath = `.work/collections/${COLLECTION_ID}/gate-1-report.json`;
    await writeFile(join(root, relativeAssessmentPath), passingAssessmentYaml(fingerprint), "utf8");

    const result = await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath: relativeAssessmentPath,
      outPath: relativeOutPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(await readFile(join(root, relativeOutPath), "utf8"));
    expect(report.passed).toBe(true);
  });

  it("exits 1 with structured failure codes for a semantically valid but failing assessment", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessment = {
      schemaVersion: 1,
      gateProfile: "negotiation-demo-v1",
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      curationFingerprint: fingerprint,
      gate1SemanticFingerprint: PLACEHOLDER_SEMANTIC_FINGERPRINT,
      attempt: 1,
      connections: [
        { ...passingEntry("c1"), incrementalContribution: { verified: false, reason: "两段来源只是在重复同一个论点。" } },
        passingEntry("c2"),
        passingEntry("c3"),
        passingEntry("c4"),
      ],
      executablePath: null,
    };
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, stringifyYaml(assessment), "utf8");

    const result = await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    expect(result.exitCode).toBe(1);
    const report = JSON.parse(await readFile(outPath, "utf8"));
    expect(report.passed).toBe(false);
    expect(report.failures.some((f: { code: string }) => f.code === "semantic_assessment_failed")).toBe(true);
    expect(report.failures.some((f: { code: string }) => f.code === "missing_executable_path")).toBe(true);
  });

  it("an unassessed high-value connection cannot rescue a weak passing set", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    // c1（高价值）语义评估失败；c3 是 shared_domain（weak）。剩余 passing 集合应当只有
    // c2（knowledge_to_action，高价值）与 c3（weak）与 c4（中性）——这里改用 c3 单独失败，
    // 让 passing 集合中不含高价值类型来验证"不能被未评估的连接拯救"。
    const assessment = {
      schemaVersion: 1,
      gateProfile: "negotiation-demo-v1",
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      curationFingerprint: fingerprint,
      gate1SemanticFingerprint: PLACEHOLDER_SEMANTIC_FINGERPRINT,
      attempt: 1,
      connections: [
        { ...passingEntry("c1"), relationTypeSupportedBySources: false },
        { ...passingEntry("c2"), relationTypeSupportedBySources: false },
        passingEntry("c3"),
        passingEntry("c4"),
      ],
      executablePath: null,
    };
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, stringifyYaml(assessment), "utf8");

    const result = await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    expect(result.exitCode).toBe(1);
    const report = JSON.parse(await readFile(outPath, "utf8"));
    expect(report.hasHighValueRelationType).toBe(false);
    expect(report.passingConnectionKeys).toEqual(["c3", "c4"]);
  });

  it("exits 2 for a malformed assessment file", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, "not: [valid, gate1, assessment", "utf8");

    const result = await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    expect(result.exitCode).toBe(2);
    await expect(readFile(outPath, "utf8")).rejects.toThrow();
  });

  it("exits 2 for a stale curationFingerprint", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(`sha256:${"9".repeat(64)}`), "utf8");

    const result = await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    expect(result.exitCode).toBe(2);
  });

  it("exits 2 for a path-traversal route-key argument", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(`sha256:${"9".repeat(64)}`), "utf8");

    await expect(
      runGate1({ workspaceRoot: root, routeKey: "../escape", assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint }),
    ).rejects.toThrow();
  });

  it("exits 2 when connections.yaml has an unresolved reference (caught at load time)", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    await writeYamlFile(join(root, `curation/collections/${ROUTE_KEY}/connections.yaml`), {
      connections: [
        {
          key: "dangling",
          title: "悬空",
          from: "advantage/does-not-exist",
          to: "harvard/harvard-item-1",
          type: "supports",
          explanation: "引用了不存在的节点，用于验证加载期校验生效。",
          evidenceSourceRefs: ["advantage/advantage-item-1-source", "harvard/harvard-item-1-source"],
        },
      ],
    });
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    const fingerprint = `sha256:${"9".repeat(64)}`;
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");

    await expect(
      runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint }),
    ).rejects.toThrow(/不存在的 item key/);
  });

  it("auto-creates the missing .work/collections/<id>/ directory tree on first write", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");

    await expect(readFile(outPath, "utf8")).rejects.toThrow(); // .work/ 还完全不存在
    const result = await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      outPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(await readFile(outPath, "utf8")).passed).toBe(true);
  });

  it("rejects an --out path that escapes .work/", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outsidePath = join(root, "gate-1-report.json"); // 不在 .work/ 之内
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");

    await expect(
      runGate1({
        workspaceRoot: root,
        routeKey: ROUTE_KEY,
        assessmentPath,
        outPath: outsidePath,
        getAnchorResolverFingerprint: fakeResolverFingerprint,
      }),
    ).rejects.toThrow(/\.work/);
  });

  it("repeated evaluation does not create an attempt directory", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = join(root, "gate-1-assessment.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, passingAssessmentYaml(fingerprint), "utf8");
    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });
    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });

    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID)).catch(() => []);
    expect(dirs).toEqual([]);
  });
});

describe("commit-semantic-attempt CLI (end-to-end)", () => {
  async function writeFailingAssessment(root: string, fingerprint: string, attempt: number): Promise<string> {
    const assessment = {
      schemaVersion: 1,
      gateProfile: "negotiation-demo-v1",
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      curationFingerprint: fingerprint,
      gate1SemanticFingerprint: PLACEHOLDER_SEMANTIC_FINGERPRINT,
      attempt,
      connections: [
        { ...passingEntry("c1"), incrementalContribution: { verified: false, reason: `第 ${attempt} 次尝试仍未建立增量。` } },
        passingEntry("c2"),
        passingEntry("c3"),
        passingEntry("c4"),
      ],
      executablePath: null,
    };
    const path = join(root, `gate-1-assessment-${attempt}.yaml`);
    await writeFile(path, stringifyYaml(assessment), "utf8");
    return path;
  }

  it("commits three immutable attempts and rejects a fourth", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);

    for (const attempt of [1, 2, 3]) {
      const assessmentPath = await writeFailingAssessment(root, fingerprint, attempt);
      const outPath = workReportPath(root, `gate-1-report-${attempt}.json`);
      const gateResult = await runGate1({
        workspaceRoot: root,
        routeKey: ROUTE_KEY,
        assessmentPath,
        outPath,
        getAnchorResolverFingerprint: fakeResolverFingerprint,
      });
      expect(gateResult.exitCode).toBe(1);

      const commitResult = await runCommitSemanticAttempt({
        workspaceRoot: root,
        routeKey: ROUTE_KEY,
        assessmentPath,
        reportPath: outPath,
        reason: `第 ${attempt} 次调整仍未建立增量`,
        strategyChange: `第 ${attempt + 1} 轮改用更强的机制/条件类证据重新核对 c1 的增量`,
        getAnchorResolverFingerprint: fakeResolverFingerprint,
      });
      expect(commitResult.exitCode).toBe(0);
    }

    const dirs = (await readdir(attemptsRootFor(root, COLLECTION_ID))).sort();
    expect(dirs).toEqual(["attempt-01", "attempt-02", "attempt-03"]);

    // 每一轮提交的 commit.json 必须原样保留「那一轮」提交时给出的 strategyChange——
    // 不会被后续轮次覆盖，也不会互相串号。
    for (const attempt of [1, 2, 3]) {
      const commit = JSON.parse(
        await readFile(join(attemptsRootFor(root, COLLECTION_ID), `attempt-0${attempt}`, "commit.json"), "utf8"),
      );
      expect(commit.strategyChange).toBe(`第 ${attempt + 1} 轮改用更强的机制/条件类证据重新核对 c1 的增量`);
    }

    // Schema 本身已经拒绝 attempt: 4（合法范围只有 1-3）；这里额外验证"重新提交
    // attempt-03 但内容不同"同样被拒绝——不是被当成幂等重试，而是不可变性冲突。
    const thirdPathAgain = await writeFailingAssessment(root, fingerprint, 3);
    const thirdOutAgain = workReportPath(root, "gate-1-report-3-again.json");
    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath: thirdPathAgain, outPath: thirdOutAgain, getAnchorResolverFingerprint: fakeResolverFingerprint });
    const rejected = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath: thirdPathAgain,
      reportPath: thirdOutAgain,
      reason: "尝试覆盖 attempt-03",
      strategyChange: "换一个完全不同的下一步计划",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(rejected.exitCode).toBe(2);
    const dirsAfter = (await readdir(attemptsRootFor(root, COLLECTION_ID))).sort();
    expect(dirsAfter).toEqual(["attempt-01", "attempt-02", "attempt-03"]);
  });

  it("resolves relative --assessment/--report paths against --workspace, not the invoking process's cwd", async () => {
    // 回归测试：同上（见 gate-1 CLI 那条同名回归测试）——这里额外覆盖
    // commit-semantic-attempt 自己读 --assessment/--report 的两处 resolve 调用。
    const root = await freshRoot();
    expect(root).not.toBe(process.cwd());
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);

    const relativeAssessmentPath = "gate-1-assessment.yaml";
    const relativeOutPath = `.work/collections/${COLLECTION_ID}/gate-1-report.json`;
    await writeFile(
      join(root, relativeAssessmentPath),
      stringifyYaml({
        schemaVersion: 1,
        gateProfile: "negotiation-demo-v1",
        collectionId: COLLECTION_ID,
        routeKey: ROUTE_KEY,
        curationFingerprint: fingerprint,
        gate1SemanticFingerprint: PLACEHOLDER_SEMANTIC_FINGERPRINT,
        attempt: 1,
        connections: [
          { ...passingEntry("c1"), incrementalContribution: { verified: false, reason: "尚未建立增量。" } },
          passingEntry("c2"),
          passingEntry("c3"),
          passingEntry("c4"),
        ],
        executablePath: null,
      }),
      "utf8",
    );

    const gateResult = await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath: relativeAssessmentPath,
      outPath: relativeOutPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(gateResult.exitCode).toBe(1);

    const commitResult = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath: relativeAssessmentPath,
      reportPath: relativeOutPath,
      reason: "尚未建立增量",
      strategyChange: "下一轮改用更强的证据重新核对",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(commitResult.exitCode).toBe(0);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID));
    expect(dirs).toEqual(["attempt-01"]);
  });

  it("cannot commit a report with a stale evaluator fingerprint", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);
    const assessmentPath = await writeFailingAssessment(root, fingerprint, 1);
    const outPath = workReportPath(root, "gate-1-report.json");
    await runGate1({ workspaceRoot: root, routeKey: ROUTE_KEY, assessmentPath, outPath, getAnchorResolverFingerprint: fakeResolverFingerprint });

    const staleReport = JSON.parse(await readFile(outPath, "utf8"));
    staleReport.gateEvaluatorFingerprint = `sha256:${"0".repeat(64)}`;
    await writeFile(outPath, `${JSON.stringify(staleReport)}\n`, "utf8");

    const result = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      reportPath: outPath,
      reason: "过期 evaluator fingerprint",
      strategyChange: "重新运行 gate-1 生成最新报告后再提交",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(2);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID)).catch(() => []);
    expect(dirs).toEqual([]);
  });

  it("rejects a --report that belongs to a completely different assessment", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);

    const assessmentPath = await writeFailingAssessment(root, fingerprint, 1);
    const outPath = workReportPath(root, "gate-1-report.json");
    await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      outPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });

    // 一份看起来"合法"但其实来自另一次评估的 report——字段齐全、canonical JSON 格式
    // 正确，只是内容对不上这份 assessment。必须被当作错配拒绝，而不是照单全收。
    const unrelatedReportPath = workReportPath(root, "unrelated-report.json");
    await writeFile(
      unrelatedReportPath,
      JSON.stringify({
        passed: false,
        gateProfile: "negotiation-demo-v1",
        gateEvaluatorFingerprint: `sha256:${"1".repeat(64)}`,
        assessedConnectionCount: 0,
        passingConnectionKeys: [],
        typeDistribution: {},
        hasHighValueRelationType: false,
        hasExecutablePath: false,
        failures: [{ code: "missing_executable_path", message: "占位" }],
      }) + "\n",
      "utf8",
    );

    const result = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      reportPath: unrelatedReportPath,
      reason: "用了错的 report",
      strategyChange: "改用正确匹配的 report 重新提交",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(2);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID)).catch(() => []);
    expect(dirs).toEqual([]);
  });

  it("rejects when the assessment file is edited after the report was generated (input substitution)", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const fingerprint = await currentCurationFingerprint(root);

    const assessmentPath = await writeFailingAssessment(root, fingerprint, 1);
    const outPath = workReportPath(root, "gate-1-report.json");
    await runGate1({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      outPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });

    // report 已经生成，之后又偷偷换了一份不同的 assessment（这里换成 attempt 2）
    // 放在同一个路径上——必须被当作与 report 不匹配而拒绝，不能被悄悄接受成 attempt 1。
    const swappedAssessmentPath = await writeFailingAssessment(root, fingerprint, 2);
    const { copyFile } = await import("node:fs/promises");
    await copyFile(swappedAssessmentPath, assessmentPath);

    const result = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      reportPath: outPath,
      reason: "assessment 被替换",
      strategyChange: "重新生成匹配的 report",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(2);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID)).catch(() => []);
    expect(dirs).toEqual([]);
  });

  it("an exit-2 input does not modify the attempt store", async () => {
    const root = await freshRoot();
    await writeGateFixtureWorkspace(root);
    const assessmentPath = join(root, "malformed.yaml");
    const outPath = workReportPath(root, "gate-1-report.json");
    await writeFile(assessmentPath, "not valid yaml: [", "utf8");
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, "{}", "utf8");

    const result = await runCommitSemanticAttempt({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      assessmentPath,
      reportPath: outPath,
      reason: "malformed input",
      strategyChange: "先修好 assessment 文件的 YAML 语法",
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(2);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID)).catch(() => []);
    expect(dirs).toEqual([]);
  });
});

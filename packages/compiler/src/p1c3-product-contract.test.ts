import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workspaceRoot = join(import.meta.dirname, "..", "..", "..");
const spec = readFileSync(join(workspaceRoot, "docs/product/product-spec.md"), "utf8");
const workflow = readFileSync(join(workspaceRoot, "docs/agent/curation-workflow.md"), "utf8");
const acceptance = readFileSync(join(workspaceRoot, "docs/acceptance/2026-08-17-p1-c3.md"), "utf8");
const combined = [spec, workflow, acceptance].join("\n");
const retiredRecurationState = ["awaiting", "recuration_confirmation"].join("_");

describe("P1-C3 product contract", () => {
  it("declares every stable machine term", () => {
    for (const term of [
      "present_generation_confirmation",
      "awaiting_generation_review",
      "presentationHash",
      "presentationRevision",
      "skillDestinationChoices",
      "recurationContext",
      "derived-theme-documents.json",
      "connection-candidates.json",
      "connection-disposition-receipt.json",
      "EXHAUSTIVE_THEME_PAIR_LIMIT",
      "exhaustive",
      "retrieval",
      "collectionBookKeys",
      "scoped_theme_ref",
      "proposedConnection",
      "recuration_required",
      "connection_theme_pair_budget_exceeded",
      "serve-snapshots",
      "local-sources",
      "sourceSha256",
      "workflow_order_only",
      "development contract cutover",
    ]) expect(combined, `缺少机器术语：${term}`).toContain(term);
  });

  it("does not smuggle in the deferred scale or identity contracts", () => {
    for (const term of [
      "book-pair-selection-request.json",
      "connection-partition-manifest.json",
      "connection-progress.json",
      "connection-transfer-ledger.json",
      "isolated_rebuild",
    ]) expect(combined, `本计划不得声明已推迟的术语：${term}`).not.toContain(term);
  });

  it("retires the old recuration confirmation instead of requiring it twice", () => {
    // Decision 96 mandated the retired recuration-confirmation state. Appending Decision 122a without
    // editing 96 would leave the formal spec demanding both the state and its removal.
    const decision96 = /^96\..*?(?=^97\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision96, "Decision 96 必须就地标记被取代").toMatch(/122a|已由 Decision 122a 取代/);
    // The only surviving mentions must be retirement notices, never a live requirement.
    for (const match of spec.matchAll(new RegExp(`^.*${retiredRecurationState}.*$`, "gm"))) {
      expect(match[0], `Decision 中仍把旧状态当作有效状态：${match[0]}`).toMatch(/取代|~~|已删除/);
    }
  });

  it("declares the complete atomic cutover including quality review and durable closure authority", () => {
    const decision122 = /^122\..*?(?=^122a\.)/ms.exec(spec)?.[0] ?? "";
    const decision122Contract = decision122.replace(/\s+/g, " ");
    expect(decision122Contract).toContain("八项破坏性合同切换");
    for (const [index, cutover] of [
      `workflow-run v4→v5，新增 \`awaiting_generation_review\` / \`present_generation_confirmation\` 并删除 \`${retiredRecurationState}\`（已删除）/ \`${["confirm", "recuration"].join("_")}\``,
      "`pairAssessmentSchema` v1→`connectionDispositionReceiptSchema` v2",
      "`curationProfileContractSchema` 的 `requirePairAssessment`→`requireConnectionDisposition`， `profileContractVersion` 升至 `2.0.0`",
      "`curationTransferManifestSchema` v1→v2，新增 `collectionBookKeys` 与 theme-document / candidate / disposition 三类 artifact kind，并固定 `derived-theme-documents.json`、`connection-candidates.json`、`connection-disposition-receipt.json`",
      "`connections` contract 版本升至 `2.0.0`",
      "`qualityReviewSchema.schemaVersion` 1→2",
      "`QUALITY_REVIEW_CONTRACT_VERSION` 2.0.0→3.0.0",
      "`connection-closure.lock.json`",
    ].entries()) {
      expect(decision122Contract, `Decision 122 缺少第 ${index + 1} 项完整切换`).toContain(cutover);
    }
    expect(decision122Contract, "不得再声称只有两次破坏性").not.toMatch(/两次破坏性/);
  });

  it("freezes non-waivable retrieval and connection authority semantics", () => {
    const decision126 = /^126\..*?(?=^127\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision126).toContain("overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)");
    const decision127 = /^127\..*?(?=^128\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision127).toContain("零条 accepted relation");
    expect(decision127).toContain("minCrossBookEdgeCount");
    expect(decision127).toContain("publication write lock");
    expect(decision127).toContain("逐字节继承");
    expect(combined).not.toContain("acknowledgedIsolatedBookKeys");
  });

  it("retires every superseded recuration decision term", () => {
    const decision122a = /^122a\..*?(?=^123\.)/ms.exec(spec)?.[0] ?? "";
    const decision122aContract = decision122a.replace(/\s+/g, " ");
    expect(decision122aContract).toContain("不存在独立的 `recurationDecision`");
    expect(decision122aContract).toContain("唯一的 `generationDecision`");
    expect(decision122aContract).toContain("第二次确认");
    expect(decision122aContract).toContain(`${retiredRecurationState}\`（已删除）`);
    expect(decision122aContract).toContain("`recurationContext`");
  });

  it("freezes the P1-C3 acceptance skeleton", () => {
    for (const heading of [
      "Presentation 持久化与 destination 展示",
      "Confirmation 保证等级",
      "Book Map 风险复核",
      "每主题一份派生文档",
      "`collectionBookKeys` 闭包修复",
      "双模式候选生成",
      "逐候选 disposition",
      "`proposedConnection` 精确相等",
      "黄金 fixture 冻结",
      "Snapshot 一致性",
      "Fresh-Agent receipt",
      "Published E2E",
      "完整回归",
    ]) expect(acceptance, `验收骨架缺少小节：${heading}`).toContain(`## ${heading}`);
  });
});

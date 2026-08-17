import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workspaceRoot = join(import.meta.dirname, "..", "..", "..");
const spec = readFileSync(join(workspaceRoot, "docs/product/product-spec.md"), "utf8");
const workflow = readFileSync(join(workspaceRoot, "docs/agent/curation-workflow.md"), "utf8");
const combined = spec + workflow;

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
    // Decision 96 mandated `awaiting_recuration_confirmation`. Appending Decision 122a without
    // editing 96 would leave the formal spec demanding both the state and its removal.
    const decision96 = /^96\..*?(?=^97\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision96, "Decision 96 必须就地标记被取代").toMatch(/122a|已由 Decision 122a 取代/);
    // The only surviving mentions must be retirement notices, never a live requirement.
    for (const match of spec.matchAll(/^.*awaiting_recuration_confirmation.*$/gm)) {
      expect(match[0], `Decision 中仍把旧状态当作有效状态：${match[0]}`).toMatch(/取代|~~|已删除/);
    }
  });

  it("declares all five cutovers, not a smaller number", () => {
    const decision122 = /^122\..*?(?=^122a\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision122).toContain("五项");
    for (const term of [
      "requireConnectionDisposition",
      "collectionBookKeys",
      "profileContractVersion",
    ]) expect(decision122, `Decision 122 漏报切换项：${term}`).toContain(term);
    expect(decision122, "不得再声称只有两次切换").not.toMatch(/两次破坏性/);
  });
});

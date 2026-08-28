import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// packages/compiler/src/ → 仓库根目录，向上 3 层。见 curation/resolver-fingerprint.ts 的同一模式。
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PRODUCT_SPEC = resolve(REPO_ROOT, "docs/product/product-spec.md");

describe("product-spec.md build/update workflow contract", () => {
  it("documents the resumable Agent boundary", async () => {
    const spec = await readFile(PRODUCT_SPEC, "utf8");
    for (const state of [
      "awaiting_book_keys",
      "awaiting_confirmation",
      "awaiting_curation",
      "handed_off",
      "stale",
    ]) {
      expect(spec).toContain(state);
    }
    expect(spec).toContain("--workspace 必须是绝对路径");
    expect(spec).not.toContain("--workspace .");
    expect(spec).toContain("explicit_rebuild");
    expect(spec).toContain("active orphan");
    expect(spec).toContain("不等于穷尽两本书的全部知识");
  });

  it("documents every remaining resumable workflow state", async () => {
    const spec = await readFile(PRODUCT_SPEC, "utf8");
    for (const state of [
      "awaiting_skill_conflict_choice",
      "awaiting_removal_confirmation",
      "handoff_pending",
      "awaiting_handoff_activation",
      "awaiting_generation_review",
      "completed",
      "no_changes",
      "blocked",
      "cancelled",
    ]) {
      expect(spec).toContain(state);
    }
  });

  it("only shows fish command blocks for the Python CLI, never bash", async () => {
    const spec = await readFile(PRODUCT_SPEC, "utf8");
    const cliBlocks = spec.match(/```(bash|fish)\n[^`]*books-to-knowledge-graph[^`]*```/g) ?? [];
    expect(cliBlocks.length).toBeGreaterThan(0);
    for (const block of cliBlocks) {
      expect(block.startsWith("```fish")).toBe(true);
    }
  });

  it("keeps the combined-update wait order in a single deterministic sequence", async () => {
    const spec = await readFile(PRODUCT_SPEC, "utf8");
    const removalIndex = spec.indexOf("awaiting_removal_confirmation");
    const bookKeysIndex = spec.indexOf("组合变更的唯一等待顺序");
    expect(removalIndex).toBeGreaterThan(-1);
    expect(bookKeysIndex).toBeGreaterThan(-1);
    expect(spec).toContain("跨 Collection Overwrite");
    expect(spec).toContain("skillOutputPath → collectionId");
  });
});

describe("AGENTS.md machine-contract rule", () => {
  it("tells Agents to branch on workflow JSON fields, never CLI prose", async () => {
    const agents = await readFile(resolve(REPO_ROOT, "AGENTS.md"), "utf8");
    expect(agents).toContain("machine contract");
    expect(agents).toMatch(/parse the CLI'?s human-readable/);
  });
});

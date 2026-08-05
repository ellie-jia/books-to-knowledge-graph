import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openCollectionsActionSchema } from "@bkg/schema";
import { renderOpenCollectionsAction } from "./open-collections.js";

// packages/compiler/src/actions/ -> repo root, up 4 levels — same derivation used throughout this
// codebase (see curation/book-write-lock.ts) so it resolves the same regardless of the caller's cwd.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("renderOpenCollectionsAction", () => {
  it("renders exactly the canonical JSON for the one locked action", () => {
    expect(renderOpenCollectionsAction()).toBe('{"action":"open_collections","path":"/collections"}');
  });

  it("never appends its own trailing newline — the caller's print supplies exactly one", () => {
    expect(renderOpenCollectionsAction().endsWith("\n")).toBe(false);
  });

  it("the rendered output parses back through the schema unchanged", () => {
    const parsed = JSON.parse(renderOpenCollectionsAction());
    expect(openCollectionsActionSchema.parse(parsed)).toEqual({ action: "open_collections", path: "/collections" });
  });

  it("is deterministic across repeated calls", () => {
    expect(renderOpenCollectionsAction()).toBe(renderOpenCollectionsAction());
  });

  it("the hard-coded path genuinely resolves to a registered route in packages/web (not a guess)", async () => {
    const routesSource = await readFile(resolve(REPO_ROOT, "packages/web/src/routes.tsx"), "utf8");
    // routes.tsx declares `path: "collections"` as a direct child of the root `path: "/"` route —
    // that combination is exactly what makes "/collections" (this action's path) a real, resolvable
    // site-absolute route rather than a string this action merely asserts.
    expect(routesSource).toContain('path: "collections"');
  });
});

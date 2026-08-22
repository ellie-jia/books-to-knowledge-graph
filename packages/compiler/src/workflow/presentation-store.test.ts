import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { presentationRelativePath, readPresentation, writePresentation } from "./presentation-store.js";
import { buildLocalConfirmationShown, parseAndVerifyGenerationConfirmationShown } from "./generation-confirmation-shown.js";

const RUN_ID = "run_344f47bd64aa5ad6e7a70e070f437a2f";

const baseEffectiveConfig = {
  bookKeys: ["advantage"],
  collectionName: "谈判合集",
  skillName: "negotiation-collection",
  skillOutputPath: ".agents/skills/x",
  purpose: "reference" as const,
  depth: "study" as const,
  curationProfile: "deep" as const,
};

const roots: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
  roots.push(root);
  await mkdir(join(root, `.work/collections/${RUN_ID}`), { recursive: true, mode: 0o700 });
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function presentation(revision: number, overrides: Record<string, unknown> = {}) {
  return buildLocalConfirmationShown({
    runId: RUN_ID,
    requestHash: `sha256:${"a".repeat(64)}`,
    revision,
    candidateBooks: [{
      bookKey: "advantage", title: "优势谈判", chapterCount: 68, paragraphCount: 2400,
      sourceGranularity: "paragraph", traceabilityStatus: "complete", parserFingerprint: "parser-1",
      sourceFormat: "epub", parserProfile: "epub-v1", physicalUnitCount: 68, structureSource: "nav",
    }],
    skillDestinationChoices: [
      { root: ".agents/skills", skillOutputPath: ".agents/skills/x", rootState: "existing", recommended: true },
    ],
    recurationContext: null,
    effectiveConfig: { ...baseEffectiveConfig, skillOutputPath: ".agents/skills/x" },
    chapterTransferManifest: null,
    ...overrides,
  });
}

describe("presentation store", () => {
  it("writes revision 0000 and returns the shown object's own hash", async () => {
    const root = await workspace();
    const value = presentation(0);
    const written = await writePresentation(root, RUN_ID, value);
    expect(written.relativePath).toBe(`.work/collections/${RUN_ID}/confirmations/generation-presentation-0000.json`);
    const raw = JSON.parse(await readFile(join(root, written.relativePath), "utf8"));
    expect(raw.presentationHash).toBeUndefined();
    expect(written.shownHash).toBe(value.shownHash);
    expect(() => parseAndVerifyGenerationConfirmationShown(raw)).not.toThrow();
  });

  it("is idempotent for identical bytes at the same revision", async () => {
    const root = await workspace();
    const value = presentation(0);
    const first = await writePresentation(root, RUN_ID, value);
    const second = await writePresentation(root, RUN_ID, value);
    expect(second.shownHash).toBe(first.shownHash);
  });

  it("refuses to overwrite the same revision with different bytes", async () => {
    const root = await workspace();
    await writePresentation(root, RUN_ID, presentation(0));
    const conflicting = presentation(0, { effectiveConfig: { ...baseEffectiveConfig, collectionName: "改名了" } });
    await expect(writePresentation(root, RUN_ID, conflicting)).rejects.toThrow(/已存在且内容不同/);
  });

  it("reads exactly the requested revision, never the newest one", async () => {
    const root = await workspace();
    const first = await writePresentation(root, RUN_ID, presentation(0));
    await writePresentation(root, RUN_ID, presentation(1));
    const read = await readPresentation(root, RUN_ID, 0);
    expect(read.shownHash).toBe(first.shownHash);
  });

  it("rejects a post-write edit through the recomputed shownHash", async () => {
    const root = await workspace();
    const written = await writePresentation(root, RUN_ID, presentation(0));
    const path = join(root, written.relativePath);
    const parsed = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...parsed, requestHash: `sha256:${"b".repeat(64)}` }), "utf8");
    await expect(readPresentation(root, RUN_ID, 0)).rejects.toThrow(/shownHash/);
  });

  it("rejects an invalid runId instead of deriving a path from it", async () => {
    const root = await workspace();
    await expect(readPresentation(root, "run_abc", 0)).rejects.toThrow(/runId/);
    expect(() => presentationRelativePath("../escape", 0)).toThrow(/runId/);
  });

  it("rejects a symlinked confirmations directory", async () => {
    const root = await workspace();
    await mkdir(join(root, "elsewhere"), { recursive: true });
    await symlink(join(root, "elsewhere"), join(root, `.work/collections/${RUN_ID}/confirmations`), "dir");
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
  });

  it("rejects a symlinked ancestor at any depth, not just the leaf", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
    roots.push(root);
    await mkdir(join(root, "elsewhere/collections", RUN_ID), { recursive: true });
    await mkdir(join(root, ".work"), { recursive: true });
    await symlink(join(root, "elsewhere/collections"), join(root, ".work/collections"), "dir");
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
  });

  it("never creates the run directory itself", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
    roots.push(root);
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/run 目录不存在/);
  });

  it("refuses to follow a pre-planted symlink at the presentation path", async () => {
    const root = await workspace();
    const target = join(root, "planted.json");
    await writeFile(target, "{}", "utf8");
    await mkdir(join(root, `.work/collections/${RUN_ID}/confirmations`), { recursive: true, mode: 0o700 });
    await symlink(target, join(root, presentationRelativePath(RUN_ID, 0)));
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
    await expect(readPresentation(root, RUN_ID, 0)).rejects.toThrow(/symlink/);
  });

  it("derives a stable relative path", () => {
    expect(presentationRelativePath(RUN_ID, 12)).toBe(
      `.work/collections/${RUN_ID}/confirmations/generation-presentation-0012.json`,
    );
  });
});

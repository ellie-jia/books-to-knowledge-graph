import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COLLECTION_ID, ROUTE_KEY, writeFormalWorkspace } from "../curation/formal-workspace.test-support.js";
import { assertNoTargetOverlaps, resolveSkillDestination } from "../skill/manifest.js";
import {
  SkillConflictError,
  allowedSkillConflictChoices,
  assertConfirmedSkillDestinationAuthorized,
  assertValidSkillConflictChoice,
  assessSkillConflict,
  buildSkillOwnerIndex,
  toSkillConflictRequest,
  validateSkillRename,
} from "./skill-conflict.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-skill-conflict-"));
  await writeFormalWorkspace(tempRoot);
  return tempRoot;
}

const OTHER_COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9b";

describe("buildSkillOwnerIndex", () => {
  it("indexes the existing Collection's Skill path by its collectionId and routeKey", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    expect(index.get(".agents/skills/curation-test")).toEqual({ collectionId: COLLECTION_ID, routeKey: ROUTE_KEY });
  });

  it("returns an empty index for a workspace with no Collections yet", async () => {
    tempRoot = await mkdtemp(join(tmpdir(), "bkg-skill-conflict-empty-"));
    const index = await buildSkillOwnerIndex(tempRoot);
    expect(index.size).toBe(0);
  });
});

describe("assessSkillConflict", () => {
  it("reports no_conflict for a path that neither exists nor is owned", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    const target = await resolveSkillDestination(root, ".agents/skills/brand-new", "brand-new");

    const assessment = await assessSkillConflict(root, target, null, index);

    expect(assessment.kind).toBe("no_conflict");
  });

  it("reports unowned_legacy for a directory that exists on disk but no collection.yaml declares", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, ".agents/skills/legacy-thing"), { recursive: true });
    const index = await buildSkillOwnerIndex(root);
    const target = await resolveSkillDestination(root, ".agents/skills/legacy-thing", "legacy-thing");

    const assessment = await assessSkillConflict(root, target, null, index);

    expect(assessment.kind).toBe("unowned_legacy");
  });

  it("reports same_owner when the current Collection already owns the target", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    const target = await resolveSkillDestination(root, ".agents/skills/curation-test", "curation-test");

    const assessment = await assessSkillConflict(root, target, COLLECTION_ID, index);

    expect(assessment.kind).toBe("same_owner");
    expect(assessment.kind !== "no_conflict" ? assessment.owner : null).toEqual({
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
    });
  });

  it("reports cross_owner when a different Collection owns the target", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    const target = await resolveSkillDestination(root, ".agents/skills/curation-test", "curation-test");

    const assessment = await assessSkillConflict(root, target, OTHER_COLLECTION_ID, index);

    expect(assessment.kind).toBe("cross_owner");
  });

  it("build's null currentCollectionId can never produce same_owner — there is no self yet", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    const target = await resolveSkillDestination(root, ".agents/skills/curation-test", "curation-test");

    const assessment = await assessSkillConflict(root, target, null, index);

    expect(assessment.kind).toBe("cross_owner");
  });
});

describe("allowedSkillConflictChoices", () => {
  it("unowned_legacy allows exactly Overwrite and Rename", () => {
    expect(allowedSkillConflictChoices("unowned_legacy")).toEqual(["overwrite", "rename"]);
  });

  it("same_owner allows Update/Fold-in, Overwrite, and Rename", () => {
    expect(allowedSkillConflictChoices("same_owner")).toEqual(["update_fold_in", "overwrite", "rename"]);
  });

  it("cross_owner allows only Update/Fold-in owner and Rename — never Overwrite", () => {
    expect(allowedSkillConflictChoices("cross_owner")).toEqual(["update_fold_in", "rename"]);
  });

  it("assertValidSkillConflictChoice rejects cross_owner + overwrite", () => {
    expect(() => assertValidSkillConflictChoice("cross_owner", "overwrite")).toThrow(SkillConflictError);
  });

  it("assertValidSkillConflictChoice accepts a choice that is on the allowed list", () => {
    expect(() => assertValidSkillConflictChoice("same_owner", "overwrite")).not.toThrow();
  });
});

describe("validateSkillRename", () => {
  it("accepts a fresh, unowned, nonexistent target", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    const target = await validateSkillRename(root, "negotiation-playbook", ".agents/skills/negotiation-playbook", index);
    expect(target.relativePath).toBe(".agents/skills/negotiation-playbook");
  });

  it("rejects an invalid slug", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    await expect(
      validateSkillRename(root, "Not A Slug", ".agents/skills/Not A Slug", index),
    ).rejects.toThrow();
  });

  it("rejects a target already owned by another Collection", async () => {
    const root = await freshWorkspace();
    const index = await buildSkillOwnerIndex(root);
    await expect(
      validateSkillRename(root, "curation-test", ".agents/skills/curation-test", index),
    ).rejects.toThrow(SkillConflictError);
  });

  it("rejects a target that already exists on disk even if unowned", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, ".agents/skills/legacy-thing"), { recursive: true });
    const index = await buildSkillOwnerIndex(root);
    await expect(
      validateSkillRename(root, "legacy-thing", ".agents/skills/legacy-thing", index),
    ).rejects.toThrow(SkillConflictError);
  });
});

describe("toSkillConflictRequest", () => {
  it("returns null for no_conflict — that status is never persisted with a conflict request", () => {
    expect(toSkillConflictRequest({ kind: "no_conflict", skillOutputPath: ".agents/skills/brand-new" })).toBeNull();
  });

  it("projects unowned_legacy with ownerCollectionId: null", () => {
    expect(
      toSkillConflictRequest({ kind: "unowned_legacy", skillOutputPath: ".agents/skills/legacy-thing", owner: null }),
    ).toEqual({ conflictKind: "unowned_legacy", skillOutputPath: ".agents/skills/legacy-thing", ownerCollectionId: null });
  });

  it("projects same_owner/cross_owner with the owner's collectionId", () => {
    const owner = { collectionId: COLLECTION_ID, routeKey: ROUTE_KEY };
    expect(toSkillConflictRequest({ kind: "cross_owner", skillOutputPath: ".agents/skills/curation-test", owner })).toEqual({
      conflictKind: "cross_owner",
      skillOutputPath: ".agents/skills/curation-test",
      ownerCollectionId: COLLECTION_ID,
    });
  });
});

describe("assertConfirmedSkillDestinationAuthorized", () => {
  it("accepts the current Collection's own destination after Update/Fold-in", async () => {
    const root = await freshWorkspace();
    await expect(
      assertConfirmedSkillDestinationAuthorized(
        root,
        "curation-test",
        ".agents/skills/curation-test",
        COLLECTION_ID,
        { kind: "update_fold_in", renamedSkillName: null },
      ),
    ).resolves.toBeUndefined();
  });

  it("allows only an explicitly scoped recuration to reuse its current Collection destination without a conflict choice", async () => {
    const root = await freshWorkspace();
    await expect(
      assertConfirmedSkillDestinationAuthorized(
        root,
        "curation-test",
        ".agents/skills/curation-test",
        COLLECTION_ID,
        null,
        { allowImplicitSameOwner: true },
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertConfirmedSkillDestinationAuthorized(
        root,
        "curation-test",
        ".agents/skills/curation-test",
        COLLECTION_ID,
        null,
      ),
    ).rejects.toThrow(/冲突选择/);
  });

  it("rejects a Rename decision whose final approved-root path is an existing legacy directory", async () => {
    const root = await freshWorkspace();
    await mkdir(join(root, ".github/skills/renamed-skill"), { recursive: true });
    await expect(
      assertConfirmedSkillDestinationAuthorized(
        root,
        "renamed-skill",
        ".github/skills/renamed-skill",
        COLLECTION_ID,
        { kind: "rename", renamedSkillName: "renamed-skill" },
      ),
    ).rejects.toThrow(/已经存在/);
  });
});

async function writeSecondCollection(root: string): Promise<void> {
  const routeKey = "second-collection--b00002";
  await mkdir(join(root, "curation/collections", routeKey), { recursive: true });
  const yaml = [
    `id: ${OTHER_COLLECTION_ID}`,
    "name: Second Collection",
    "description: 用于验证多 Collection owner index 的第二份合成 fixture Collection。",
    "skill_name: second-collection",
    "slug: second-collection",
    "contentLocale: zh-CN",
    "bookKeys: [book-a]",
    "sourceInputs: [data/books/book-a.epub]",
    "skillOutputPath: .agents/skills/second-collection/",
    "purpose: synthesis",
    "depth: study",
    "curationProfile: standard",
    "defaultCanvasPresetKey: full-graph",
    "releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 }",
    "",
  ].join("\n");
  await writeFile(join(root, "curation/collections", routeKey, "collection.yaml"), yaml, "utf8");
}

describe("publishing all routes yields one owner per Skill target with no overlaps", () => {
  it("builds a non-overlapping owner index across multiple independent Collections", async () => {
    const root = await freshWorkspace();
    await writeSecondCollection(root);

    const index = await buildSkillOwnerIndex(root);

    expect(index.size).toBe(2);
    expect(index.get(".agents/skills/curation-test")).toEqual({ collectionId: COLLECTION_ID, routeKey: ROUTE_KEY });
    expect(index.get(".agents/skills/second-collection")).toEqual({
      collectionId: OTHER_COLLECTION_ID,
      routeKey: "second-collection--b00002",
    });

    const targets = [...index.entries()].map(([relativePath, owner]) => ({
      logicalId: owner.collectionId,
      relativePath,
    }));
    expect(() => assertNoTargetOverlaps(targets)).not.toThrow();
    const uniqueOwnersPerPath = new Set(targets.map((target) => target.relativePath));
    expect(uniqueOwnersPerPath.size).toBe(targets.length);
  });

  it("rejects an authority manifest where two different Collections claim the same Skill path", async () => {
    const root = await freshWorkspace();
    const routeKey = "duplicate-claim--c00003";
    await mkdir(join(root, "curation/collections", routeKey), { recursive: true });
    const yaml = [
      `id: ${OTHER_COLLECTION_ID}`,
      "name: Duplicate Claim",
      "description: 与第一个 Collection 声明同一个 skillOutputPath，制造损坏的 authority 清单。",
      "skill_name: curation-test",
      "slug: curation-test",
      "contentLocale: zh-CN",
      "bookKeys: [book-a]",
      "sourceInputs: [data/books/book-a.epub]",
      "skillOutputPath: .agents/skills/curation-test/",
      "purpose: synthesis",
      "depth: study",
      "curationProfile: standard",
      "defaultCanvasPresetKey: full-graph",
      "releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 }",
      "",
    ].join("\n");
    await writeFile(join(root, "curation/collections", routeKey, "collection.yaml"), yaml, "utf8");

    await expect(buildSkillOwnerIndex(root)).rejects.toThrow(SkillConflictError);
  });
});

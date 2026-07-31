import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { artifactManifestSchema } from "@bkg/schema";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertNoTargetOverlaps,
  buildArtifactManifest,
  resolveSkillDestination,
  validateTargetAncestors,
  type ValidatedTarget,
} from "./manifest.js";

const execFileAsync = promisify(execFile);
let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-skill-manifest-"));
  return root;
}

function target(logicalId: string, relativePath: string): ValidatedTarget {
  return { logicalId, relativePath };
}

describe("resolveSkillDestination", () => {
  it("returns a logical target, never a filesystem capability", async () => {
    const workspaceRoot = await freshRoot();

    const destination = await resolveSkillDestination(workspaceRoot, ".agents/skills/demo/", "demo");
    expect(destination).toEqual({
      logicalId: "demo",
      relativePath: ".agents/skills/demo",
    });
    expect(JSON.stringify(destination)).not.toContain(workspaceRoot);
    expect(destination).not.toHaveProperty("absolutePath");
  });

  it("accepts only the configured skill name directly under an approved root", async () => {
    const workspaceRoot = await freshRoot();

    for (const value of [
      "/tmp/demo",
      "../demo",
      ".git/hooks/demo",
      ".agents/skills",
      ".agents/skills/not-the-skill-name",
      "dist/demo",
      "compiled/demo",
      "curation/demo",
      "local-sources/demo",
      ".work/demo",
    ]) {
      await expect(resolveSkillDestination(workspaceRoot, value, "demo")).rejects.toThrow();
    }
  });

  it("rejects Windows separators rather than treating them as portable target paths", async () => {
    const workspaceRoot = await freshRoot();

    await expect(
      resolveSkillDestination(workspaceRoot, ".agents\\skills\\demo", "demo"),
    ).rejects.toThrow();
    await expect(validateTargetAncestors(workspaceRoot, ".agents/skills/..\\outside")).rejects.toThrow();
  });

  it("rejects an existing symbolic-link ancestor", async () => {
    const workspaceRoot = await freshRoot();
    const linkedDirectory = await mkdtemp(join(tmpdir(), "bkg-skill-link-target-"));
    await mkdir(join(linkedDirectory, "skills"));
    await symlink(linkedDirectory, join(workspaceRoot, ".agents"));

    await expect(
      resolveSkillDestination(workspaceRoot, ".agents/skills/demo", "demo"),
    ).rejects.toThrow(/symbolic link/i);

    await rm(linkedDirectory, { recursive: true, force: true });
  });

  it("rejects an existing FIFO ancestor", async () => {
    const workspaceRoot = await freshRoot();
    await mkdir(join(workspaceRoot, ".agents"));
    await execFileAsync("mkfifo", [join(workspaceRoot, ".agents", "skills")]);

    await expect(
      resolveSkillDestination(workspaceRoot, ".agents/skills/demo", "demo"),
    ).rejects.toThrow();
  });

  it("rejects an existing special-file ancestor", async () => {
    const workspaceRoot = await freshRoot();
    await mkdir(join(workspaceRoot, ".agents"));
    await writeFile(join(workspaceRoot, ".agents", "skills"), "not a directory", "utf8");

    await expect(
      resolveSkillDestination(workspaceRoot, ".agents/skills/demo", "demo"),
    ).rejects.toThrow();
  });
});

describe("assertNoTargetOverlaps", () => {
  it("rejects two Collections that publish to the same Skill destination", () => {
    expect(() =>
      assertNoTargetOverlaps([
        target("collection-a", ".agents/skills/demo"),
        target("collection-b", ".agents/skills/demo"),
      ]),
    ).toThrow(/overlap/i);
  });

  it("rejects transaction targets where one target is the other's parent", () => {
    expect(() =>
      assertNoTargetOverlaps([
        target("parent", ".agents/skills/demo"),
        target("child", ".agents/skills/demo/references"),
      ]),
    ).toThrow(/overlap/i);
  });

  it("rejects a Skill target that overlaps another publication target", () => {
    expect(() =>
      assertNoTargetOverlaps([
        target("skill:collection-a", ".agents/skills/demo"),
        target("publication:references", ".agents/skills/demo/references"),
      ]),
    ).toThrow(/overlap/i);
  });

  it("cannot bypass overlap checks with a Windows separator collision", () => {
    expect(() =>
      assertNoTargetOverlaps([
        target("skill:collection-a", ".agents/skills/demo"),
        target("publication:duplicate", ".agents\\skills\\demo"),
      ]),
    ).toThrow();
  });
});

describe("buildArtifactManifest", () => {
  it("is deterministic for identical bytes supplied in a different order", () => {
    const first = buildArtifactManifest([
      { path: "references/two.md", contents: "第二" },
      { path: "SKILL.md", contents: "first" },
    ]);
    const second = buildArtifactManifest([
      { path: "SKILL.md", contents: "first" },
      { path: "references/two.md", contents: "第二" },
    ]);

    expect(first).toEqual(second);
    expect(first.files.map((file) => file.path)).toEqual(["SKILL.md", "references/two.md"]);
  });

  it("uses the schema's code-point order for non-BMP artifact paths", () => {
    const manifest = buildArtifactManifest([
      { path: "😀.md", contents: "emoji" },
      { path: "\uE000.md", contents: "private-use" },
    ]);

    expect(manifest.files.map((file) => file.path)).toEqual(["\uE000.md", "😀.md"]);
    expect(artifactManifestSchema.safeParse(manifest).success).toBe(true);
  });

  it("rejects two contents for the same normalized path", () => {
    expect(() =>
      buildArtifactManifest([
        { path: "SKILL.md", contents: "first" },
        { path: "SKILL.md", contents: "second" },
      ]),
    ).toThrow();
  });

  it("rejects unsafe artifact paths", () => {
    for (const path of [
      "/SKILL.md",
      "../SKILL.md",
      "references/../SKILL.md",
      "C:\\SKILL.md",
      "references\\SKILL.md",
    ]) {
      expect(() => buildArtifactManifest([{ path, contents: "content" }])).toThrow();
    }
  });
});

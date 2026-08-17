import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { discoverSkillDestinations, SkillDestinationError } from "./skill-destinations.js";

const roots: string[] = [];
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bkg-skill-dest-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("discoverSkillDestinations", () => {
  it.each(["../escape", "bad\\name", "bad\0name"])("rejects invalid skill name %j", async (skillName) => {
    const root = await workspace();
    await expect(discoverSkillDestinations(root, skillName)).rejects.toBeInstanceOf(SkillDestinationError);
  });

  it("returns every safe approved root, existing and creatable alike", async () => {
    const root = await workspace();
    await mkdir(join(root, ".agents/skills"), { recursive: true });
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    // All four APPROVED_SKILL_ROOTS are safe here: .agents/skills exists, the other three are creatable.
    expect(choices).toHaveLength(4);
    expect(choices.map((choice) => choice.skillOutputPath)).toContain(".agents/skills/negotiation-collection");
    expect(choices.some((choice) => choice.rootState === "existing")).toBe(true);
    expect(choices.some((choice) => choice.rootState === "creatable")).toBe(true);
  });

  it("marks exactly one choice recommended and prefers an existing root", async () => {
    const root = await workspace();
    await mkdir(join(root, ".claude/skills"), { recursive: true });
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    const recommended = choices.filter((choice) => choice.recommended);
    expect(recommended).toHaveLength(1);
    expect(recommended[0]!.skillOutputPath).toBe(".claude/skills/negotiation-collection");
  });

  it("returns choices in canonical sorted order", async () => {
    const root = await workspace();
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    expect(choices).toEqual([...choices].sort((left, right) => left.skillOutputPath < right.skillOutputPath ? -1 : 1));
  });

  it("rejects a symlinked or non-directory workspace root", async () => {
    const target = await workspace();
    const symlinkParent = await workspace();
    const symlinkedRoot = join(symlinkParent, "workspace");
    await symlink(target, symlinkedRoot, "dir");
    await expect(discoverSkillDestinations(symlinkedRoot, "negotiation-collection")).rejects.toThrow(
      "workspaceRoot 是 symlink，拒绝使用",
    );

    const fileParent = await workspace();
    const fileRoot = join(fileParent, "workspace");
    await writeFile(fileRoot, "not a directory", "utf8");
    await expect(discoverSkillDestinations(fileRoot, "negotiation-collection")).rejects.toThrow(
      "workspaceRoot 必须是目录",
    );
  });

  it("rejects a symlinked workspace root when the path has a trailing slash", async () => {
    const target = await workspace();
    const symlinkParent = await workspace();
    const symlinkedRoot = join(symlinkParent, "workspace");
    await symlink(target, symlinkedRoot, "dir");
    await expect(discoverSkillDestinations(`${symlinkedRoot}/`, "negotiation-collection")).rejects.toThrow(
      "workspaceRoot 是 symlink，拒绝使用",
    );
  });

  it("drops a symlinked root but keeps the remaining safe ones", async () => {
    const root = await workspace();
    await mkdir(join(root, "elsewhere"), { recursive: true });
    await mkdir(join(root, ".agents"), { recursive: true });
    await symlink(join(root, "elsewhere"), join(root, ".agents/skills"), "dir");
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    expect(choices.map((choice) => choice.root)).not.toContain(".agents/skills");
    expect(choices).toHaveLength(3);
  });

  it("throws only when every approved root is unsafe", async () => {
    const root = await workspace();
    // Block all four roots by placing a regular file where each root's first segment must be a dir.
    for (const segment of [".agents", ".claude", ".github", ".copilot"]) {
      await writeFile(join(root, segment), "not a directory", "utf8");
    }
    await expect(discoverSkillDestinations(root, "negotiation-collection")).rejects.toThrow(/没有安全的 Skill 落点/);
  });
});

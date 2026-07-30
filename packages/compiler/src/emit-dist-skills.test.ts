import { countGraphemes, skillReferenceIndexSchema } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildSkillFiles } from "./emit-dist-skills.js";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

const FIXTURE = "fixtures/ui/minimal";

async function build() {
  const fixture = await loadFixture(FIXTURE);
  const input = fixtureToCompileInput(fixture);
  return buildSkillFiles(
    fixture,
    buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) }),
  );
}

describe("buildSkillFiles", () => {
  it("emits SKILL.md with the required frontmatter", async () => {
    const files = await build();
    const skill = files.find((file) => file.path === "SKILL.md")!;
    expect(skill.contents).toMatch(/^---\nname: fixture-collection\n/);
    expect(skill.contents).toContain("## Source and Synthesis Policy");
  });

  it("documents the path-free resolver contract with collection scope", async () => {
    const files = await build();
    const skill = files.find((file) => file.path === "SKILL.md")!;
    expect(skill.contents).toContain(
      "resolve --collection 019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    );
    expect(skill.contents).toContain("--source <bookKey/sourceLabel> --context span");
  });

  it("emits references as an anchor index, never chapter text", async () => {
    const files = await build();
    const paths = files.map((file) => file.path);
    expect(paths).toContain("references/index.json");
    expect(paths.some((path) => /^references\/books\/.+\.md$/.test(path))).toBe(false);
  });

  it("keeps every reference quote inside the skill excerpt budget", async () => {
    const files = await build();
    const index = JSON.parse(files.find((file) => file.path === "references/index.json")!.contents);
    expect(() => skillReferenceIndexSchema.parse(index)).not.toThrow();
    for (const entry of Object.values(index.references) as Array<{ quote: string }>) {
      expect(countGraphemes(entry.quote)).toBeLessThanOrEqual(150);
    }
  });

  it("reuses the exact canonical portable quote from dist/data", async () => {
    const fixture = await loadFixture(FIXTURE);
    const input = fixtureToCompileInput(fixture);
    const data = buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) });
    const files = buildSkillFiles(fixture, data);
    const index = JSON.parse(files.find((file) => file.path === "references/index.json")!.contents);
    for (const span of data.sources) {
      expect(index.references[span.key].quote).toBe(span.quote);
    }
  });

  it("writes no machine-local paths into the portable skill", async () => {
    const files = await build();
    for (const file of files) {
      expect(file.contents).not.toMatch(/local-sources\//);
      expect(file.contents).not.toMatch(/compiled\//);
      expect(file.contents).not.toMatch(/\/Users\//);
      expect(file.contents).not.toContain("localPath");
    }
  });

  it("is deterministic and canonically serialized", async () => {
    const first = await build();
    const second = await build();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const COMPILER_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const COMPILER_PACKAGE = resolve(COMPILER_SRC, "../package.json");

async function productionTypescriptFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.includes("test-support") &&
        !entry.name.endsWith("-e2e-support.ts")
      ) files.push(path);
    }
  };
  await visit(root);
  return files;
}

describe("Plan A collection-isolation architecture", () => {
  it("uses the direct workflow CLI as the production package entrypoint", async () => {
    const packageJson = JSON.parse(await readFile(COMPILER_PACKAGE, "utf8")) as { readonly main?: string };
    expect(packageJson.main).toBe("./src/compile/cli.ts");
    const productionCli = await readFile(join(COMPILER_SRC, "compile/cli.ts"), "utf8");
    expect(productionCli).not.toMatch(/(?:from|import\()[^\n]*["']\.\.\/load-fixture(?:\.js)?["']/u);
    expect(productionCli).not.toMatch(/(?:from|import\()[^\n]*["']\.\.\/cli(?:\.js)?["']/u);
  });

  it("does not expose removed global curation, staging, or publication entrypoints", async () => {
    const compileCli = await readFile(join(COMPILER_SRC, "compile/cli.ts"), "utf8");
    expect(compileCli).not.toMatch(/case\s+["'](?:staging|publish)["']/u);
    await expect(readFile(join(COMPILER_SRC, "curation/cli.ts"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    for (const obsolete of [
      "publication/authority-inventory.ts",
      "publication/publication-lock.ts",
      "workflow/publication-legacy-v3-bridge.ts",
    ]) {
      await expect(readFile(join(COMPILER_SRC, obsolete), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("allows workspace-root legacy filesystem resolution only in explicit migration tools or fixture loaders", async () => {
    const filesystemReaderCallAllowlist = new Map<string, readonly string[]>([
      ["agent-curation/actions.ts", ["candidateRoot"]],
      ["authority/reader.ts", ["authorityRoot"]], // The constructor declaration itself.
      ["chapter-analysis/finalize.ts", ["candidateCompiledRoot", "candidateCurationRoot"]],
      ["curation/load-curation.ts", ["candidateWorkspaceRoot"]],
      ["load-fixture.ts", ["root"]], // Fixture compiler, unreachable from the production entrypoint.
      ["migration/import-legacy-seeds.ts", ["workspaceRoot"]], // Sole legacy global reader.
      // One-shot prehash sealed-build migrator; reads current pointers/builds but never old curation.
      ["migration/attest-package-tree-hashes.ts", []],
      ["workflow/direct-activation.ts", ["authorityRoot"]],
    ]);
    const filesystemReaderOffenders: string[] = [];
    const rawLegacyPathOffenders: string[] = [];
    const legacySegment = String.raw`(?:\b(?:COMPILED_BOOKS_DIR|CURATION_BOOKS_DIR|CURATION_COLLECTIONS_DIR)\b|["'](?:compiled\/books|curation\/(?:books|collections)))`;
    const rawFilesystemLegacyPath = new RegExp(
      String.raw`(?:join|resolve)\(\s*(?:resolve\(\s*)?[A-Za-z_$][\w$]*(?:\s*\))?\s*,\s*${legacySegment}`,
      "u",
    );
    for (const path of await productionTypescriptFiles(COMPILER_SRC)) {
      const source = await readFile(path, "utf8");
      const name = relative(COMPILER_SRC, path);
      for (const match of source.matchAll(/createFilesystemReader\(\s*([A-Za-z_$][\w$]*)\s*\)/gu)) {
        const argument = match[1] ?? "<unknown>";
        if (!(filesystemReaderCallAllowlist.get(name) ?? []).includes(argument)) {
          filesystemReaderOffenders.push(`${name}:${argument}`);
        }
      }
      if (rawFilesystemLegacyPath.test(source) && ![
        "load-fixture.ts", // Fixture compiler, unreachable from the production entrypoint.
        "migration/import-legacy-seeds.ts", // Sole production migration from the pre-isolation tree.
        "migration/attest-package-tree-hashes.ts", // One-shot migration of prehash isolated builds.
      ].includes(name)) {
        rawLegacyPathOffenders.push(name);
      }
    }
    expect(filesystemReaderOffenders.sort()).toEqual([]);
    expect(rawLegacyPathOffenders.sort()).toEqual([]);
  });
});

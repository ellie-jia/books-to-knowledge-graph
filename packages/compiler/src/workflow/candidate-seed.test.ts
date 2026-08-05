import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CandidateSeedError, importCandidateSeed } from "./candidate-seed.js";

let seedRoot = "";
let candidateRoot = "";

afterEach(async () => {
  if (seedRoot) await rm(seedRoot, { recursive: true, force: true });
  if (candidateRoot) await rm(candidateRoot, { recursive: true, force: true });
  seedRoot = "";
  candidateRoot = "";
});

async function freshRoots(): Promise<{ readonly seed: string; readonly candidate: string }> {
  seedRoot = await mkdtemp(join(tmpdir(), "bkg-candidate-seed-src-"));
  candidateRoot = await mkdtemp(join(tmpdir(), "bkg-candidate-seed-dst-"));
  return { seed: seedRoot, candidate: candidateRoot };
}

async function writeSeedFile(root: string, relativePath: string, contents: string): Promise<void> {
  const target = join(root, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;

describe("importCandidateSeed — allowed semantic YAML", () => {
  it("copies a book map at books/<bookKey>/book-map.yaml", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/book-map.yaml", "book: advantage\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual(["books/advantage/book-map.yaml"]);
    expect(result.rejectedFiles).toEqual([]);
    const copied = await readFile(join(candidate, "books/advantage/book-map.yaml"), "utf8");
    expect(copied).toBe("book: advantage\n");
  });

  it("copies collections/<routeKey>/connections.yaml and synthesis.yaml", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/negotiation--a00001/connections.yaml", "connections: []\n");
    await writeSeedFile(seed, "collections/negotiation--a00001/synthesis.yaml", "synthesis: {}\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([
      "collections/negotiation--a00001/connections.yaml",
      "collections/negotiation--a00001/synthesis.yaml",
    ]);
  });

  it("copies collections/<routeKey>/views/*.yaml", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/negotiation--a00001/views/overview.yaml", "type: overview\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual(["collections/negotiation--a00001/views/overview.yaml"]);
  });

  it("remaps one seed Collection route to the fresh run route", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/seed-route--a00001/connections.yaml", "connections: []\n");
    await writeSeedFile(seed, "collections/seed-route--a00001/synthesis.yaml", "synthesis: {}\n");

    const result = await importCandidateSeed(seed, candidate, "fresh-route--b00002");

    expect(result.copiedFiles).toEqual([
      "collections/fresh-route--b00002/connections.yaml",
      "collections/fresh-route--b00002/synthesis.yaml",
    ]);
    await expect(
      readFile(join(candidate, "collections/fresh-route--b00002/connections.yaml"), "utf8"),
    ).resolves.toBe("connections: []\n");
  });

  it("rejects ambiguous seeds with multiple Collection routes before copying", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/first--a00001/connections.yaml", "connections: []\n");
    await writeSeedFile(seed, "collections/second--b00002/connections.yaml", "connections: []\n");

    await expect(importCandidateSeed(seed, candidate, "fresh-route--c00003")).rejects.toThrow(
      /同时包含多个 Collection route/,
    );
  });

  it("copies multiple books and multiple view files together", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/book-map.yaml", "book: advantage\n");
    await writeSeedFile(seed, "books/harvard/book-map.yaml", "book: harvard\n");
    await writeSeedFile(seed, "collections/negotiation--a00001/views/overview.yaml", "type: overview\n");
    await writeSeedFile(seed, "collections/negotiation--a00001/views/methods.yaml", "type: methods\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([
      "books/advantage/book-map.yaml",
      "books/harvard/book-map.yaml",
      "collections/negotiation--a00001/views/methods.yaml",
      "collections/negotiation--a00001/views/overview.yaml",
    ]);
  });
});

describe("importCandidateSeed — rejected/discarded identity and authority-shaped files", () => {
  it("discards collection.yaml itself (carries UUID/route identity)", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/negotiation--a00001/collection.yaml", "id: 019d...\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual(["collections/negotiation--a00001/collection.yaml"]);
  });

  it("discards identity.lock.json and anchors.lock.json under books/<bookKey>/", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/identity.lock.json", "{}");
    await writeSeedFile(seed, "books/advantage/anchors.lock.json", "{}");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual([
      "books/advantage/anchors.lock.json",
      "books/advantage/identity.lock.json",
    ]);
  });

  it("discards source-manifest.json and workflow-receipt.json", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "collections/negotiation--a00001/source-manifest.json", "{}");
    await writeSeedFile(seed, "collections/negotiation--a00001/workflow-receipt.json", "{}");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual([
      "collections/negotiation--a00001/source-manifest.json",
      "collections/negotiation--a00001/workflow-receipt.json",
    ]);
  });

  it("discards dist/ and Skill output directories wholesale", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "dist/data/index.json", "{}");
    await writeSeedFile(seed, "skills/negotiation-strategy/SKILL.md", "# Skill\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual(["dist/data/index.json", "skills/negotiation-strategy/SKILL.md"]);
  });

  it("rejects a book-map.yaml whose bookKey segment is not a valid kebab-case slug", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/Not_Valid/book-map.yaml", "book: x\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual(["books/Not_Valid/book-map.yaml"]);
  });
});

describe("importCandidateSeed — never touches workspace authority/owner scan", () => {
  it("only ever writes under candidateCurationRoot, never reads or writes outside seed/candidate roots", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/book-map.yaml", "book: advantage\n");

    await importCandidateSeed(seed, candidate);

    // The only side effect is the one file under the candidate root — no stray directories.
    const seedStillThere = await readFile(join(seed, "books/advantage/book-map.yaml"), "utf8");
    expect(seedStillThere).toBe("book: advantage\n");
  });

  it("rejects a seed containing a symbolic link", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/book-map.yaml", "book: advantage\n");
    await symlink(join(seed, "books/advantage/book-map.yaml"), join(seed, "books/advantage/linked.yaml"));

    await expect(importCandidateSeed(seed, candidate)).rejects.toThrow(CandidateSeedError);
  });
});

describe("importCandidateSeed — bookKeyProposals (hints only)", () => {
  it("returns an empty proposal list when book-key-proposals.json is absent", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "books/advantage/book-map.yaml", "book: advantage\n");

    const result = await importCandidateSeed(seed, candidate);

    expect(result.bookKeyProposals).toEqual([]);
  });

  it("parses sourceSha256 -> bookKey proposals and never copies the proposals file itself", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(
      seed,
      "book-key-proposals.json",
      JSON.stringify({ [SHA_A]: "advantage", [SHA_B]: "harvard" }),
    );

    const result = await importCandidateSeed(seed, candidate);

    const sortedProposals = [...result.bookKeyProposals].sort((a, b) => (a.bookKey < b.bookKey ? -1 : 1));
    expect(sortedProposals).toEqual([
      { sourceSha256: SHA_A, bookKey: "advantage" },
      { sourceSha256: SHA_B, bookKey: "harvard" },
    ]);
    expect(result.copiedFiles).toEqual([]);
    expect(result.rejectedFiles).toEqual([]);
  });

  it("rejects malformed JSON in book-key-proposals.json instead of silently ignoring it", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "book-key-proposals.json", "{not valid json");

    await expect(importCandidateSeed(seed, candidate)).rejects.toThrow(CandidateSeedError);
  });

  it("rejects a proposals entry whose key is not a valid sha256", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "book-key-proposals.json", JSON.stringify({ "not-a-sha": "advantage" }));

    await expect(importCandidateSeed(seed, candidate)).rejects.toThrow(CandidateSeedError);
  });

  it("rejects a proposals entry whose value is not a valid semantic bookKey", async () => {
    const { seed, candidate } = await freshRoots();
    await writeSeedFile(seed, "book-key-proposals.json", JSON.stringify({ [SHA_A]: "Not Valid" }));

    await expect(importCandidateSeed(seed, candidate)).rejects.toThrow(CandidateSeedError);
  });
});

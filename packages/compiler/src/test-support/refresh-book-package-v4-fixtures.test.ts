import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = join(process.cwd(), "packages/compiler/src/test-support/refresh-book-package-v4-fixtures.ts");

const MANIFESTS = [
  "fixtures/ui/minimal/compiled/books/fixture-alpha/manifest.json",
  "fixtures/ui/minimal/compiled/books/fixture-beta/manifest.json",
  "fixtures/ui/publication/compiled/books/publication-alpha/manifest.json",
  "fixtures/ui/publication/compiled/books/publication-beta/manifest.json",
  "fixtures/ui/views/compiled/books/views-alpha/manifest.json",
  "fixtures/ui/views/compiled/books/views-beta/manifest.json",
] as const;

const ANCHORS: readonly [string, string, string, string, string, string] = [
  MANIFESTS[0].replace(/manifest\.json$/, "anchors.json"),
  MANIFESTS[1].replace(/manifest\.json$/, "anchors.json"),
  MANIFESTS[2].replace(/manifest\.json$/, "anchors.json"),
  MANIFESTS[3].replace(/manifest\.json$/, "anchors.json"),
  MANIFESTS[4].replace(/manifest\.json$/, "anchors.json"),
  MANIFESTS[5].replace(/manifest\.json$/, "anchors.json"),
];

const LOCKS = [
  "fixtures/ui/minimal/curation/books/fixture-alpha/anchors.lock.json",
  "fixtures/ui/minimal/curation/books/fixture-beta/anchors.lock.json",
  "fixtures/ui/publication/curation/books/publication-alpha/anchors.lock.json",
  "fixtures/ui/publication/curation/books/publication-beta/anchors.lock.json",
  "fixtures/ui/views/curation/books/views-alpha/anchors.lock.json",
  "fixtures/ui/views/curation/books/views-beta/anchors.lock.json",
] as const;

const ALL_PATHS = [...MANIFESTS, ...ANCHORS, ...LOCKS];

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function cloneRealFixturesInto(root: string): Promise<void> {
  for (const relativePath of ALL_PATHS) {
    const destination = join(root, relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(process.cwd(), relativePath), destination);
  }
}

/**
 * Runs the script with `cwd` fixed at the real repo root — so `--import tsx` and the
 * script's own `@bkg/schema` import still resolve through the real `node_modules` — while
 * `--root` redirects the script's own file I/O to the isolated `fixtureRoot`, keeping this
 * test from ever touching the real committed fixtures.
 */
function run(args: readonly string[], fixtureRoot: string): { readonly status: number; readonly stderr: string } {
  try {
    execFileSync("node", ["--import", "tsx", SCRIPT, ...args, "--root", fixtureRoot], {
      cwd: process.cwd(),
      stdio: "pipe",
    });
    return { status: 0, stderr: "" };
  } catch (error) {
    const failure = error as { status: number | null; stderr: Buffer };
    return { status: failure.status ?? 1, stderr: failure.stderr.toString("utf8") };
  }
}

describe("refresh-book-package-v4-fixtures", () => {
  it("rejects an invocation with neither --check nor --write", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const result = run([], workspaceRoot);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--check");
  });

  it("--check passes against the committed, already-migrated fixtures", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const result = run(["--check"], workspaceRoot);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("--check fails when a manifest drifts back to Book Package v3", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const target = join(workspaceRoot, MANIFESTS[0]);
    const manifest = JSON.parse(await readFile(target, "utf8")) as { bookPackageSchemaVersion: number };
    await writeFile(target, JSON.stringify({ ...manifest, bookPackageSchemaVersion: 3 }), "utf8");

    const result = run(["--check"], workspaceRoot);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("drift");
    expect(result.stderr).toContain(MANIFESTS[0]);
  });

  it("--check fails when an anchors.json drifts back to spineHref", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const target = join(workspaceRoot, ANCHORS[0]);
    const anchorsFile = JSON.parse(await readFile(target, "utf8")) as {
      bookKey: string;
      anchors: Array<{ documentRef: string; sourcePosition: { href: string; fragment: string | null } }>;
    };
    const [first, ...restAnchors] = anchorsFile.anchors;
    const { documentRef, sourcePosition, ...rest } = first!;
    await writeFile(
      target,
      JSON.stringify({
        ...anchorsFile,
        anchors: [{ ...rest, spineHref: documentRef, fragment: sourcePosition.fragment }, ...restAnchors],
      }),
      "utf8",
    );

    const result = run(["--check"], workspaceRoot);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("drift");
    expect(result.stderr).toContain(ANCHORS[0]);
  });

  it("--write is idempotent: rewriting the already-correct fixtures changes nothing", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const before = await Promise.all(ALL_PATHS.map((path) => readFile(join(workspaceRoot, path), "utf8")));

    expect(run(["--write"], workspaceRoot).status).toBe(0);

    const after = await Promise.all(ALL_PATHS.map((path) => readFile(join(workspaceRoot, path), "utf8")));
    expect(after).toEqual(before);
  });

  it("--write repairs manifest+anchors drift and updates the matching lock's parserFingerprint together", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-refresh-fixtures-"));
    await cloneRealFixturesInto(workspaceRoot);
    const manifestPath = MANIFESTS[0];
    const anchorsPath = ANCHORS[0];
    const lockPath = LOCKS[0];
    const originalManifest = await readFile(join(workspaceRoot, manifestPath), "utf8");
    const originalAnchors = await readFile(join(workspaceRoot, anchorsPath), "utf8");

    const manifest = JSON.parse(originalManifest) as {
      bookPackageSchemaVersion: number;
      parserFingerprint: string;
      parserDescriptor: Record<string, unknown>;
    };
    await writeFile(
      join(workspaceRoot, manifestPath),
      JSON.stringify({ ...manifest, bookPackageSchemaVersion: 3, parserFingerprint: "parser_stale00000000" }),
      "utf8",
    );
    expect(run(["--check"], workspaceRoot).status).not.toBe(0);

    expect(run(["--write"], workspaceRoot).status).toBe(0);
    const repaired = await readFile(join(workspaceRoot, manifestPath), "utf8");
    expect(repaired).toBe(originalManifest);
    const repairedAnchors = await readFile(join(workspaceRoot, anchorsPath), "utf8");
    expect(repairedAnchors).toBe(originalAnchors);

    const lock = JSON.parse(await readFile(join(workspaceRoot, lockPath), "utf8")) as Record<
      string,
      { confirmed: { parserFingerprint: string }; migration: { parserFingerprint: string } }
    >;
    const repairedManifest = JSON.parse(repaired) as { parserFingerprint: string };
    for (const entry of Object.values(lock)) {
      expect(entry.confirmed.parserFingerprint).toBe(repairedManifest.parserFingerprint);
      expect(entry.migration.parserFingerprint).toBe(repairedManifest.parserFingerprint);
    }

    expect(run(["--check"], workspaceRoot).status).toBe(0);
  });
});

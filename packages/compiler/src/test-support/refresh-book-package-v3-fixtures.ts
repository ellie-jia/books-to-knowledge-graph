import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parserConfigHash, parserDescriptorFingerprint } from "@bkg/schema";

function resolveRoot(): string {
  const flagIndex = process.argv.indexOf("--root");
  if (flagIndex === -1) return process.cwd();
  const value = process.argv[flagIndex + 1];
  if (!value) throw new Error("--root requires a path argument");
  return value;
}

const ROOT = resolveRoot();
const MANIFESTS = [
  "fixtures/ui/minimal/compiled/books/fixture-alpha/manifest.json",
  "fixtures/ui/minimal/compiled/books/fixture-beta/manifest.json",
  "fixtures/ui/publication/compiled/books/publication-alpha/manifest.json",
  "fixtures/ui/publication/compiled/books/publication-beta/manifest.json",
  "fixtures/ui/views/compiled/books/views-alpha/manifest.json",
  "fixtures/ui/views/compiled/books/views-beta/manifest.json",
] as const;

const LOCKS = [
  "fixtures/ui/minimal/curation/books/fixture-alpha/anchors.lock.json",
  "fixtures/ui/minimal/curation/books/fixture-beta/anchors.lock.json",
  "fixtures/ui/publication/curation/books/publication-alpha/anchors.lock.json",
  "fixtures/ui/publication/curation/books/publication-beta/anchors.lock.json",
  "fixtures/ui/views/curation/books/views-alpha/anchors.lock.json",
  "fixtures/ui/views/curation/books/views-beta/anchors.lock.json",
] as const;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("expected a JSON object");
  }
  return value as JsonRecord;
}

async function readJson(path: string): Promise<JsonRecord> {
  return JSON.parse(await readFile(join(ROOT, path), "utf8")) as JsonRecord;
}

function migrateManifest(manifest: JsonRecord): JsonRecord {
  const descriptor = asRecord(manifest.parserDescriptor);
  const normalizationConfig = {
    ...asRecord(descriptor.normalizationConfig),
    text_unit_contract: "unicode-scalar-v1",
    max_paragraph_unicode_scalars: 12_000,
    max_paragraph_utf8_bytes: 36_000,
  };
  const payload = {
    parserCodeVersion: "1.2.0",
    anchorSchemaVersion: descriptor.anchorSchemaVersion as number,
    bookPackageSchemaVersion: 3,
    parserConfigHash: parserConfigHash(normalizationConfig as Parameters<typeof parserConfigHash>[0]),
    extractionBackend: descriptor.extractionBackend as string,
    normalizationConfig,
    pythonVersion: descriptor.pythonVersion as string,
    unicodeVersion: descriptor.unicodeVersion as string,
  };
  const parserFingerprint = parserDescriptorFingerprint({
    ...payload,
    normalizationConfig: normalizationConfig as Parameters<typeof parserConfigHash>[0],
  });
  return {
    ...manifest,
    bookPackageSchemaVersion: 3,
    parserFingerprint,
    parserDescriptor: { ...payload, parserFingerprint },
  };
}

function migrateLock(lock: JsonRecord, parserFingerprint: string): JsonRecord {
  return Object.fromEntries(
    Object.entries(lock).map(([label, entry]) => [
      label,
      {
        ...asRecord(entry),
        confirmed: { ...asRecord(asRecord(entry).confirmed), parserFingerprint },
        migration: { ...asRecord(asRecord(entry).migration), parserFingerprint },
      },
    ]),
  );
}

async function serialized(path: string): Promise<string> {
  return readFile(join(ROOT, path), "utf8");
}

async function main(): Promise<void> {
  const migratedManifests = await Promise.all(
    MANIFESTS.map(async (path) => [path, migrateManifest(await readJson(path))] as const),
  );
  const migratedLocks = await Promise.all(
    LOCKS.map(async (path) => {
      const bookKey = path.split("/").at(-2)!;
      const manifest = migratedManifests.find(([manifestPath]) => manifestPath.includes(`/books/${bookKey}/`))?.[1];
      if (!manifest) throw new Error(`fixture inventory mismatch for ${bookKey}`);
      return [path, migrateLock(await readJson(path), manifest.parserFingerprint as string)] as const;
    }),
  );
  const expected = new Map<string, string>();
  for (const [path, value] of migratedManifests) expected.set(path, `${JSON.stringify(value)}\n`);
  for (const [path, value] of migratedLocks) expected.set(path, `${JSON.stringify(value)}\n`);

  const drift = [];
  for (const [path, contents] of expected) {
    if ((await serialized(path)) !== contents) drift.push(path);
  }
  if (process.argv.includes("--check")) {
    if (drift.length > 0) throw new Error(`Book Package v3 fixture drift: ${drift.join(", ")}`);
    return;
  }
  if (!process.argv.includes("--write")) {
    throw new Error("pass --check or --write");
  }
  for (const [path, contents] of expected) await writeFile(join(ROOT, path), contents, "utf8");
}

await main();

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

const ANCHORS = MANIFESTS.map((path) => path.replace(/manifest\.json$/, "anchors.json"));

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

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("expected a JSON array");
  return value;
}

async function readJson(path: string): Promise<JsonRecord> {
  return JSON.parse(await readFile(join(ROOT, path), "utf8")) as JsonRecord;
}

const SOURCE_FORMAT = "epub" as const;
const PARSER_PROFILE = "epub-v1";

function migrateManifest(manifest: JsonRecord): JsonRecord {
  const descriptor = asRecord(manifest.parserDescriptor);
  // Read from whichever config key is actually present, then always rebuild the version/hash/
  // fingerprint fields fresh from it — this is idempotent by reconstruction, not by an early
  // exit keyed on a version number that (if tampered, or mid-migration) could disagree with
  // which config shape is really there.
  const formatConfig =
    descriptor.normalizationConfig !== undefined
      ? {
          sourceFormat: SOURCE_FORMAT,
          ...asRecord(descriptor.normalizationConfig),
          text_unit_contract: "unicode-scalar-v1",
          max_paragraph_unicode_scalars: 12_000,
          max_paragraph_utf8_bytes: 36_000,
        }
      : asRecord(descriptor.formatConfig);
  const payload = {
    parserCodeVersion: "1.2.0",
    anchorSchemaVersion: descriptor.anchorSchemaVersion as number,
    bookPackageSchemaVersion: 4,
    sourceFormat: SOURCE_FORMAT,
    parserProfile: PARSER_PROFILE,
    parserConfigHash: parserConfigHash(formatConfig as Parameters<typeof parserConfigHash>[0]),
    extractionBackend: descriptor.extractionBackend as string,
    formatConfig,
    pythonVersion: descriptor.pythonVersion as string,
    unicodeVersion: descriptor.unicodeVersion as string,
  };
  const parserFingerprint = parserDescriptorFingerprint({
    ...payload,
    formatConfig: formatConfig as Parameters<typeof parserConfigHash>[0],
  });
  return {
    ...manifest,
    bookPackageSchemaVersion: 4,
    sourceFormat: SOURCE_FORMAT,
    parserProfile: PARSER_PROFILE,
    parserFingerprint,
    parserDescriptor: { ...payload, parserFingerprint },
  };
}

function migrateAnchors(anchorsFile: JsonRecord): JsonRecord {
  const anchors = asArray(anchorsFile.anchors).map((raw) => {
    const anchor = asRecord(raw);
    if (anchor.documentRef !== undefined) return anchor; // already v4 (idempotent rerun)
    const href = anchor.spineHref as string;
    const fragment = (anchor.fragment ?? null) as string | null;
    const { spineHref: _spineHref, fragment: _fragment, ...rest } = anchor;
    void _spineHref;
    void _fragment;
    return {
      ...rest,
      documentRef: href,
      sourcePosition: { kind: "epub", href, fragment },
    };
  });
  return { ...anchorsFile, anchors };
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
  const migratedAnchors = await Promise.all(
    ANCHORS.map(async (path) => [path, migrateAnchors(await readJson(path))] as const),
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
  for (const [path, value] of migratedAnchors) expected.set(path, `${JSON.stringify(value)}\n`);
  for (const [path, value] of migratedLocks) expected.set(path, `${JSON.stringify(value)}\n`);

  const drift = [];
  for (const [path, contents] of expected) {
    if ((await serialized(path)) !== contents) drift.push(path);
  }
  if (process.argv.includes("--check")) {
    if (drift.length > 0) throw new Error(`Book Package v4 fixture drift: ${drift.join(", ")}`);
    return;
  }
  if (!process.argv.includes("--write")) {
    throw new Error("pass --check or --write");
  }
  for (const [path, contents] of expected) await writeFile(join(ROOT, path), contents, "utf8");
}

await main();

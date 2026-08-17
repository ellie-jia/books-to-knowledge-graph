import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";
import { expect, test } from "./p1c3-fixtures.js";
import type { P1C3LaunchMetadata } from "./p1c3-fixtures.js";

const views = ["overview", "full_graph", "sources", "skill"] as const;
const require = createRequire(import.meta.url);
const axeSource = readFile(require.resolve("axe-core/axe.min.js"), "utf8");

type DistIndex = {
  readonly collections: readonly {
    readonly collectionId: string;
    readonly routeKey: string;
    readonly bookCount: number;
    readonly books: readonly { readonly bookKey: string; readonly title: string }[];
    readonly crossBookEdgeCount: number;
    readonly presentationCount: number;
  }[];
};

type Collection = {
  readonly id: string;
  readonly name: string;
  readonly routeKey: string;
  readonly skillName: string;
  readonly skillBrowsePath: string;
  readonly bookKeys: readonly string[];
};

type BookRuntime = { readonly key: string; readonly localSourceFingerprint: string };
type Node = { readonly id: string; readonly bookKey: string | null };
type Edge = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly crossBook: boolean;
  readonly evidenceSourceKeys: readonly string[];
};
type Source = { readonly key: string; readonly bookKey: string };
type OverviewConnection = { readonly connectionKey: string; readonly edgeId: string; readonly bookKeys: readonly string[] };
type Overview = { readonly connections: readonly OverviewConnection[] };
type SkillManifest = {
  readonly collectionId: string;
  readonly key: string;
  readonly entryFile: string;
  readonly skillBrowsePath: string;
  readonly sourceBookKeys: readonly string[];
  readonly files: readonly { readonly path: string }[];
};
type LocalBookIndex = {
  readonly bookKey: string;
  readonly localSourceFingerprint: string;
  readonly chapters: readonly { readonly path: string; readonly sha256: string }[];
};
type SnapshotManifest = {
  readonly sessionId: string;
  readonly files: readonly { readonly root: "dist" | "local-sources"; readonly path: string; readonly sha256: string; readonly sourceSha256: string }[];
};
type AxeResult = { readonly violations: readonly { readonly id: string; readonly impact: string | null }[] };

function bytesHash(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function skillHttpPath(skillBrowsePath: string, filePath: string): string {
  const prefix = "dist/skills/";
  if (!skillBrowsePath.startsWith(prefix)) throw new Error(`unexpected Skill browse path: ${skillBrowsePath}`);
  const routeKey = skillBrowsePath.slice(prefix.length);
  const encodedFilePath = filePath.split("/").map(encodeURIComponent).join("/");
  return `/skills/${encodeURIComponent(routeKey)}/${encodedFilePath}`;
}

async function getResponse(page: Page, origin: string, path: string): Promise<import("@playwright/test").APIResponse> {
  return page.request.get(new URL(path, origin).toString());
}

async function getJson<T>(page: Page, origin: string, path: string): Promise<T> {
  const response = await getResponse(page, origin, path);
  expect(response.status(), path).toBe(200);
  return response.json() as Promise<T>;
}

async function expectNotFound(page: Page, origin: string, path: string): Promise<void> {
  expect((await getResponse(page, origin, path)).status(), path).toBe(404);
}

async function assertSeriousOrCriticalA11y(page: Page, view: string): Promise<void> {
  const axeLoaded = await page.evaluate(() => Boolean((window as unknown as { axe?: unknown }).axe));
  if (!axeLoaded) await page.addScriptTag({ content: await axeSource });
  const result = await page.evaluate(async () => {
    const axe = (window as unknown as { axe?: { run(document: Document): Promise<AxeResult> } }).axe;
    if (!axe) throw new Error("axe-core did not load");
    return axe.run(document);
  }) as AxeResult;
  const blockingViolations = result.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  expect(blockingViolations, `${view} must have no serious/critical accessibility violations`).toEqual([]);
}

async function readSnapshotManifest(launch: P1C3LaunchMetadata): Promise<SnapshotManifest> {
  const manifest = JSON.parse(await readFile(join(launch.snapshotPath, "snapshot-manifest.json"), "utf8")) as SnapshotManifest;
  expect(manifest.sessionId).toBe(launch.snapshotId);
  return manifest;
}

function assertRelationAndIndexConsistency(
  launch: P1C3LaunchMetadata,
  collection: Collection,
  index: DistIndex,
  overview: Overview,
  nodes: readonly Node[],
  edges: readonly Edge[],
  sources: readonly Source[],
): void {
  const indexEntry = index.collections.find((entry) => entry.routeKey === launch.routeKey);
  expect(index.collections).toHaveLength(1);
  expect(indexEntry).toMatchObject({
    collectionId: collection.id,
    routeKey: collection.routeKey,
    bookCount: collection.bookKeys.length,
    crossBookEdgeCount: edges.filter((edge) => edge.crossBook).length,
  });
  expect(indexEntry?.books.map((book) => book.bookKey)).toEqual([...collection.bookKeys]);
  expect(collection.bookKeys).toEqual([...launch.targetBookKeys]);

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const sourceByKey = new Map(sources.map((source) => [source.key, source]));
  for (const edge of edges) {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    expect(from, `${edge.id} from node`).toBeDefined();
    expect(to, `${edge.id} to node`).toBeDefined();
    for (const sourceKey of edge.evidenceSourceKeys) expect(sourceByKey.has(sourceKey), `${edge.id} evidence ${sourceKey}`).toBe(true);
    if (edge.crossBook) {
      expect(new Set([from?.bookKey, to?.bookKey]).size).toBe(2);
      expect([from?.bookKey, to?.bookKey].sort()).toEqual([...launch.targetBookKeys].sort());
      expect(edge.evidenceSourceKeys.map((sourceKey) => sourceByKey.get(sourceKey)?.bookKey).sort()).toEqual([...launch.targetBookKeys].sort());
    }
  }

  const acceptedConnections = overview.connections.filter((connection) => launch.acceptedRelationKeys.includes(connection.connectionKey));
  expect(acceptedConnections.map((connection) => connection.connectionKey)).toEqual([...launch.acceptedRelationKeys]);
  for (const connection of acceptedConnections) {
    expect([...connection.bookKeys].sort()).toEqual([...launch.targetBookKeys].sort());
    expect(edges.some((edge) => edge.id === connection.edgeId && edge.crossBook)).toBe(true);
  }
}

function assertManifestClosure(
  launch: P1C3LaunchMetadata,
  manifest: SnapshotManifest,
  skill: SkillManifest,
): void {
  const paths = manifest.files.map((entry) => `${entry.root}/${entry.path}`);
  const allowed = (path: string): boolean => {
    if (["dist/index.html", "dist/.vite/manifest.json", "dist/data/index.json", "local-sources/index.json"].includes(path)) return true;
    if (path.startsWith("dist/assets/")) return true;
    if (path.startsWith(`dist/data/collections/${launch.routeKey}/`)) return true;
    if (path.startsWith(`dist/skills/${launch.routeKey}/`)) return true;
    return launch.targetBookKeys.some((bookKey) => path === `dist/data/books/${bookKey}.json` || path.startsWith(`dist/data/books/${bookKey}/`) || path.startsWith(`local-sources/books/${bookKey}/`));
  };
  expect(paths.filter((path) => !allowed(path)), "snapshot contains paths outside the target closure").toEqual([]);
  expect(paths.some((path) => path.includes(launch.unrelatedRouteKey) || path.includes(launch.unrelatedBookKey))).toBe(false);
  expect(paths).toEqual(expect.arrayContaining([
    `dist/data/collections/${launch.routeKey}/collection.json`,
    `dist/data/collections/${launch.routeKey}/edges.json`,
    `dist/data/collections/${launch.routeKey}/sources.json`,
    `dist/data/collections/${launch.routeKey}/skill.json`,
    ...launch.targetBookKeys.map((bookKey) => `dist/data/books/${bookKey}.json`),
    ...launch.targetBookKeys.map((bookKey) => `local-sources/books/${bookKey}/index.json`),
    ...skill.files.map((file) => `dist/skills/${launch.routeKey}/${file.path}`),
  ]));
}

test("Gate 9 opens all four views from one dynamic run-bound launcher session", async ({ page, publishedUrls, publishedLaunch }) => {
  expect(publishedLaunch.snapshotId).toBeTruthy();
  for (const view of views) {
    const url = publishedUrls[view]!;
    expect(new URL(url).origin, `${view} must reuse the launcher origin`).toBe(publishedLaunch.origin);
    const response = await page.goto(url);
    expect(response?.status(), `${view} must be ready`).toBe(200);
    if (view === "overview") await expect(page.getByTestId("page-overview")).toBeVisible();
    if (view === "full_graph") await expect(page.getByTestId("page-explore")).toBeVisible();
    if (view === "sources") await expect(page.getByTestId("chapter-reader")).toBeVisible();
    if (view === "skill") await expect(page.getByTestId("page-skill")).toBeVisible();
    await assertSeriousOrCriticalA11y(page, view);
  }
});

test("Gate 9 proves relation/index consistency, evidence, Skill ownership, source hashes, closure, exclusion, and mobile focus", async ({ page, publishedUrls, publishedLaunch }) => {
  const origin = publishedLaunch.origin;
  const collection = await getJson<Collection>(page, origin, `/data/collections/${publishedLaunch.routeKey}/collection.json`);
  const index = await getJson<DistIndex>(page, origin, "/data/index.json");
  const overview = await getJson<Overview>(page, origin, `/data/collections/${publishedLaunch.routeKey}/views/overview.json`);
  const nodes = await getJson<readonly Node[]>(page, origin, `/data/collections/${publishedLaunch.routeKey}/nodes.json`);
  const edges = await getJson<readonly Edge[]>(page, origin, `/data/collections/${publishedLaunch.routeKey}/edges.json`);
  const sources = await getJson<readonly Source[]>(page, origin, `/data/collections/${publishedLaunch.routeKey}/sources.json`);
  assertRelationAndIndexConsistency(publishedLaunch, collection, index, overview, nodes, edges, sources);

  const skill = await getJson<SkillManifest>(page, origin, `/data/collections/${publishedLaunch.routeKey}/skill.json`);
  expect(skill).toMatchObject({ collectionId: collection.id, key: collection.skillName, skillBrowsePath: collection.skillBrowsePath, sourceBookKeys: collection.bookKeys, entryFile: "SKILL.md" });
  const skillEntryPath = skillHttpPath(skill.skillBrowsePath, skill.entryFile);
  expect(skillEntryPath).toBe(`/skills/${publishedLaunch.routeKey}/SKILL.md`);
  const skillEntryResponse = await getResponse(page, origin, skillEntryPath);
  expect(skillEntryResponse.status(), skillEntryPath).toBe(200);
  const skillText = await skillEntryResponse.text();
  expect(skillText).toContain(`# ${collection.name}`);
  for (const book of index.collections[0]!.books) expect(skillText).toContain(book.title);
  for (const file of skill.files) {
    const filePath = skillHttpPath(skill.skillBrowsePath, file.path);
    expect((await getResponse(page, origin, filePath)).status(), filePath).toBe(200);
  }

  const manifest = await readSnapshotManifest(publishedLaunch);
  assertManifestClosure(publishedLaunch, manifest, skill);
  const manifestByPath = new Map(manifest.files.map((entry) => [`${entry.root}/${entry.path}`, entry]));
  for (const entry of manifest.files) {
    const snapshotBytes = await readFile(join(publishedLaunch.snapshotPath, entry.root, entry.path));
    expect(entry.sha256, `${entry.root}/${entry.path} served hash`).toBe(bytesHash(snapshotBytes));
  }
  const sourceIndexEntry = manifestByPath.get("local-sources/index.json");
  expect(sourceIndexEntry?.sourceSha256).toBe(bytesHash(await readFile(join(publishedLaunch.workspaceRoot, "local-sources/index.json"))));
  for (const bookKey of publishedLaunch.targetBookKeys) {
    const runtime = await getJson<BookRuntime>(page, origin, `/data/books/${bookKey}.json`);
    const localBook = await getJson<LocalBookIndex>(page, origin, `/local-sources/books/${bookKey}/index.json`);
    expect(runtime.localSourceFingerprint).toBe(localBook.localSourceFingerprint);
    expect(localBook.bookKey).toBe(bookKey);
    for (const chapter of localBook.chapters) {
      const response = await getResponse(page, origin, `/local-sources/books/${bookKey}/${chapter.path}`);
      const bytes = await response.body();
      expect(response.status()).toBe(200);
      const chapterPath = `local-sources/books/${bookKey}/${chapter.path}`;
      expect(chapter.sha256, `${chapterPath} canonical chapter hash`).toBe(hashCanonical(JSON.parse(Buffer.from(bytes).toString("utf8"))));
      expect(manifestByPath.get(chapterPath)?.sourceSha256, `${chapterPath} source bytes hash`).toBe(bytesHash(bytes));
    }
  }

  await expectNotFound(page, origin, `/data/collections/${publishedLaunch.unrelatedRouteKey}/collection.json`);
  await expectNotFound(page, origin, `/data/books/${publishedLaunch.unrelatedBookKey}.json`);
  await expectNotFound(page, origin, `/local-sources/books/${publishedLaunch.unrelatedBookKey}/index.json`);

  await page.setViewportSize({ width: 390, height: 844 });
  const source = await page.goto(publishedUrls.sources!);
  expect(source?.status()).toBe(200);
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);
});

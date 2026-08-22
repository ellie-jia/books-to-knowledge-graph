import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  collectionCurationSchema,
  collectionIdSchema,
  publicationSourceManifestSchema,
  routeKeySchema,
  type CollectionCuration,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { COMPILED_COLLECTIONS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";

/**
 * Locates a Collection for `update` and reads its previously-published source manifest.
 *
 * The only authority for "does this Collection exist" is each route's
 * `curation/collections/<routeKey>/collection.yaml` — never `dist/data/index.json`, which is a
 * compiled query index, not an identity source. See product-spec.md §8.1 "已有 Collection 检测".
 */

export class LocateCollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocateCollectionError";
  }
}

export type LocatedCollection = {
  readonly routeKey: string;
  readonly collection: CollectionCuration;
};

async function readCollectionYaml(workspaceRoot: string, routeKey: string): Promise<CollectionCuration> {
  const path = join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new LocateCollectionError(
      `无法读取 ${routeKey} 的 collection.yaml：${path}（${error instanceof Error ? error.message : String(error)}）`,
    );
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (error) {
    throw new LocateCollectionError(
      `${routeKey}/collection.yaml 不是合法 YAML：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = collectionCurationSchema.safeParse(parsed);
  if (!result.success) {
    throw new LocateCollectionError(`${routeKey}/collection.yaml 不符合 collectionCurationSchema：${result.error.message}`);
  }
  return result.data;
}

async function listRouteKeys(workspaceRoot: string): Promise<readonly string[]> {
  const collectionsDir = join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR);
  let entries;
  try {
    entries = await readdir(collectionsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

/**
 * Resolves `target` to exactly one authoritative Collection. Only a full UUIDv7 or a full
 * `<slug>--<shortId>` route key are valid — a display name is rejected outright, even if some
 * Collection happens to have that exact name; the caller must disambiguate with an identifier.
 */
export async function locateCollection(workspaceRoot: string, target: string): Promise<LocatedCollection> {
  const isUuid = collectionIdSchema.safeParse(target).success;
  const isRouteKey = routeKeySchema.safeParse(target).success;
  if (!isUuid && !isRouteKey) {
    throw new LocateCollectionError(
      `${target} 既不是合法的 Collection UUID，也不是合法的 route key；纯显示名称不能用于定位 Collection`,
    );
  }

  if (isRouteKey) {
    const routeKeys = await listRouteKeys(workspaceRoot);
    if (!routeKeys.includes(target)) {
      throw new LocateCollectionError(`找不到 route key 为 ${target} 的 Collection`);
    }
    const collection = await readCollectionYaml(workspaceRoot, target);
    return { routeKey: target, collection };
  }

  const routeKeys = await listRouteKeys(workspaceRoot);
  const matches: LocatedCollection[] = [];
  for (const routeKey of routeKeys) {
    const collection = await readCollectionYaml(workspaceRoot, routeKey);
    if (collection.id === target) matches.push({ routeKey, collection });
  }
  if (matches.length === 0) {
    throw new LocateCollectionError(`找不到 UUID 为 ${target} 的 Collection`);
  }
  if (matches.length > 1) {
    throw new LocateCollectionError(
      `UUID ${target} 被多个 route 同时声明（${matches.map((match) => match.routeKey).join(", ")}），authority 清单已损坏`,
    );
  }
  return matches[0]!;
}

/**
 * Reads the authoritative `compiled/collections/<collectionId>/source-manifest.json` from the
 * last successful publish, strictly as the current v2 schema — never falls back to the legacy v1
 * shape. Publication/build-candidate/overlay and the final validator all read through here, since
 * they must only ever operate on fresh per-book-parser-identity data. `update`'s own flows
 * (change classification, and reading `sourceInputs` when the caller omits input expressions)
 * instead use `legacy-source-manifest.ts`'s `readAuthoritySourceInventoryForUpdate()`, which
 * tolerates a Collection that hasn't been re-published since the v1→v2 cutover yet. A missing
 * manifest is a hard block, never a silent fallback to `dist/`.
 */
export async function readAuthoritativeSourceManifest(
  workspaceRoot: string,
  collectionId: string,
): Promise<PublicationSourceManifest> {
  const path = join(resolve(workspaceRoot), COMPILED_COLLECTIONS_DIR, collectionId, "source-manifest.json");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new LocateCollectionError(
        `${collectionId} 没有已发布的 source-manifest.json（${path}）；省略 update 输入需要至少一次成功发布，` +
          "不会回退读取 dist/ 查询索引",
      );
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new LocateCollectionError(
      `${path} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = publicationSourceManifestSchema.safeParse(parsed);
  if (!result.success) {
    throw new LocateCollectionError(`${path} 不符合 publicationSourceManifestSchema：${result.error.message}`);
  }
  return result.data;
}

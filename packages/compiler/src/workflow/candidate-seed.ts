import { mkdir, readdir, readFile, copyFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { sha256Schema, semanticKeySchema } from "@bkg/schema";

/**
 * Imports an optional "candidate seed" — a directory shaped like a candidate curation root
 * (possibly exported from another workspace or run) — into a brand new `build` run's own
 * candidate curation root. Only semantic YAML (book maps, connections, synthesis, views) is ever
 * copied; everything identity/authority-shaped (`collection.yaml` itself, locks, source manifest,
 * workflow receipt, dist, Skill output) is silently discarded, never copied and never trusted. A
 * new build always mints its own UUID/route identity regardless of what a seed contains — see
 * product-spec.md §8.1 "同名 Skill 处理" and this repo's P0-F plan Task 15.
 */

export class CandidateSeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CandidateSeedError";
  }
}

export type BookKeyProposal = {
  readonly sourceSha256: string;
  readonly bookKey: string;
};

export type ImportedCandidateSeed = {
  /** Seed-relative paths actually copied into the candidate curation root. */
  readonly copiedFiles: readonly string[];
  /** Seed-relative paths present in the seed but never copied (identity/authority-shaped or unrecognized). */
  readonly rejectedFiles: readonly string[];
  /**
   * Hints only, never authority: the Agent may use these when submitting the real
   * `bookKeyAssignment`, but assignment still requires a fresh hash-covered decision — see
   * `resolveBookKeyAssignment` in `build-coordinator.ts`.
   */
  readonly bookKeyProposals: readonly BookKeyProposal[];
};

const BOOK_MAP_PATTERN = /^books\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/book-map\.yaml$/;
const COLLECTION_YAML_ALLOWED = new Set(["connections.yaml", "synthesis.yaml"]);
const PROPOSALS_FILE_NAME = "book-key-proposals.json";

/**
 * Allowlist, not blocklist — matches the product contract's "only accepts" wording. Anything not
 * explicitly recognized as semantic YAML is rejected, including file types nobody has thought to
 * name yet.
 */
function isAllowedSeedPath(relativePath: string): boolean {
  if (BOOK_MAP_PATTERN.test(relativePath)) return true;
  const parts = relativePath.split("/");
  if (parts[0] === "collections" && parts.length === 3 && COLLECTION_YAML_ALLOWED.has(parts[2]!)) return true;
  if (parts[0] === "collections" && parts.length === 4 && parts[2] === "views" && parts[3]!.endsWith(".yaml")) {
    return true;
  }
  return false;
}

async function walkFiles(absoluteDir: string, relativeParts: readonly string[], out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(absoluteDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new CandidateSeedError(`candidate seed 中不得包含 symbolic link：${[...relativeParts, entry.name].join("/")}`);
    }
    const childParts = [...relativeParts, entry.name];
    if (entry.isDirectory()) {
      await walkFiles(join(absoluteDir, entry.name), childParts, out);
    } else if (entry.isFile()) {
      out.push(childParts.join("/"));
    }
  }
}

async function readBookKeyProposals(seedRoot: string): Promise<readonly BookKeyProposal[]> {
  let raw: string;
  try {
    raw = await readFile(join(seedRoot, PROPOSALS_FILE_NAME), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CandidateSeedError(
      `${PROPOSALS_FILE_NAME} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CandidateSeedError(`${PROPOSALS_FILE_NAME} 必须是 sourceSha256 → bookKey 的映射对象`);
  }
  const proposals: BookKeyProposal[] = [];
  for (const [sourceSha256, bookKeyValue] of Object.entries(parsed as Record<string, unknown>)) {
    const shaResult = sha256Schema.safeParse(sourceSha256);
    if (!shaResult.success) {
      throw new CandidateSeedError(`${PROPOSALS_FILE_NAME} 中的 key 不是合法 sha256：${sourceSha256}`);
    }
    const keyResult = semanticKeySchema.safeParse(bookKeyValue);
    if (!keyResult.success) {
      throw new CandidateSeedError(`${PROPOSALS_FILE_NAME} 中 ${sourceSha256} 对应的 bookKey 不合法：${String(bookKeyValue)}`);
    }
    proposals.push({ sourceSha256, bookKey: keyResult.data });
  }
  return proposals;
}

/**
 * Copies only allowlisted semantic YAML from `seedRoot` into `candidateCurationRoot`, at the same
 * relative path. Never touches the workspace's own authority/owner scan — `seedRoot` is read-only
 * input, `candidateCurationRoot` is the run's own `.work/collections/<runId>/curation` directory.
 */
export async function importCandidateSeed(
  seedRoot: string,
  candidateCurationRoot: string,
  targetRouteKey?: string,
): Promise<ImportedCandidateSeed> {
  const absoluteSeedRoot = resolve(seedRoot);
  const absoluteCandidateRoot = resolve(candidateCurationRoot);

  const allFiles: string[] = [];
  await walkFiles(absoluteSeedRoot, [], allFiles);

  const copiedFiles: string[] = [];
  const rejectedFiles: string[] = [];
  const collectionRoutes = new Set(
    allFiles
      .map((relativePath) => relativePath.split("/"))
      .filter((parts) => parts[0] === "collections" && parts.length >= 3)
      .map((parts) => parts[1]!),
  );
  if (targetRouteKey && collectionRoutes.size > 1) {
    throw new CandidateSeedError(
      `candidate seed 同时包含多个 Collection route，无法确定性映射到 ${targetRouteKey}：${[...collectionRoutes].sort().join(", ")}`,
    );
  }
  for (const relativePath of allFiles) {
    if (relativePath === PROPOSALS_FILE_NAME) continue;
    if (!isAllowedSeedPath(relativePath)) {
      rejectedFiles.push(relativePath);
      continue;
    }
    const parts = relativePath.split("/");
    const targetRelativePath =
      targetRouteKey && parts[0] === "collections"
        ? ["collections", targetRouteKey, ...parts.slice(2)].join("/")
        : relativePath;
    const targetPath = join(absoluteCandidateRoot, targetRelativePath);
    await mkdir(dirname(targetPath), { recursive: true });
    await copyFile(join(absoluteSeedRoot, relativePath), targetPath);
    copiedFiles.push(targetRelativePath);
  }

  const bookKeyProposals = await readBookKeyProposals(absoluteSeedRoot);

  return {
    copiedFiles: copiedFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    rejectedFiles: rejectedFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    bookKeyProposals,
  };
}

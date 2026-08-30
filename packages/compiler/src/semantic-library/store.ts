import { createHash, randomBytes } from "node:crypto";
import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { canonicalJson } from "../canonical-json.js";
import { containedJoin } from "../collection-storage/paths.js";

/**
 * Immutable, Collection-independent library for sealed LLM generation results (ADR 0002/0004).
 * One store instance owns one `library/<kind>/` subtree: `requests/<requestKey>.json` maps a
 * generation-input hash to the first successfully sealed `objects/<contentId>/content.json`.
 *
 * `requestKey` and `contentId` are never the same kind of hash: a request key names generation
 * *inputs* (may legitimately map to any one of several valid outputs across attempts); a content
 * id names exact sealed *bytes*. This store enforces "first success wins" by never overwriting an
 * existing request mapping — see `seal()` below.
 */

export class SemanticLibraryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SemanticLibraryConflictError";
  }
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Durably publishes `bytes` at `path` via a same-directory temp file, fsync, then an exclusive
 * hard link — which fails rather than clobbering a concurrent writer. Returns the bytes now
 * durably on disk at `path`: either what this call just wrote (`won: true`), or what an earlier
 * writer already published there (`won: false`). This never overwrites existing content; the
 * caller decides whether a `won: false` result is a harmless duplicate or a genuine conflict.
 */
async function publishExclusive(path: string, bytes: string): Promise<{ readonly won: boolean; readonly bytes: string }> {
  const parent = dirname(path);
  const tmp = join(parent, `.tmp-${randomBytes(8).toString("hex")}`);
  await mkdir(parent, { recursive: true });
  let ownsTmp = false;
  try {
    const handle = await open(tmp, "wx");
    ownsTmp = true;
    try {
      await handle.writeFile(bytes, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(tmp, path);
      await fsyncPath(parent);
      return { won: true, bytes };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await readFile(path, "utf8");
      return { won: false, bytes: existing };
    }
  } finally {
    if (ownsTmp) {
      await unlink(tmp).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
}

function sha256OfCanonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

/** The exact content-id derivation `SemanticLibraryStore` uses internally, exposed so a reader
 * that only has raw bytes off disk (e.g. `library/gc.ts`'s retention derivation) can recompute the
 * same id without duplicating the hash — never re-implement this independently. */
export function computeContentId(idPrefix: string, content: unknown): string {
  return `${idPrefix}_${sha256OfCanonical(content)}`;
}

export type SemanticLibraryStoreOptions = {
  readonly workspaceRoot: string;
  /** Relative path from workspaceRoot to this library's own subtree, e.g. "library/book-knowledge". */
  readonly libraryRoot: string;
  /** Content-id prefix matching the domain schema, e.g. "bk" (bookKnowledgeIdSchema) or "cs". */
  readonly idPrefix: string;
};

export type SealedSemanticResult<T> = {
  readonly contentId: string;
  readonly content: T;
};

type RequestMapping = { readonly requestKey: string; readonly contentId: string };

export class SemanticLibraryStore<T> {
  constructor(private readonly options: SemanticLibraryStoreOptions) {}

  private objectPath(contentId: string): string {
    return containedJoin(this.options.workspaceRoot, this.options.libraryRoot, "objects", contentId, "content.json");
  }

  private requestPath(requestKey: string): string {
    return containedJoin(this.options.workspaceRoot, this.options.libraryRoot, "requests", `${requestKey}.json`);
  }

  private contentIdFor(content: T): string {
    return computeContentId(this.options.idPrefix, content);
  }

  /**
   * Seals `content` as the result of `requestKey`. Structural validation only (canonical-JSON
   * serializability) — the caller must validate `content` against its own domain schema
   * (`bookKnowledgeSchema`, `collectionLearningSynthesisSchema`, ...) before calling this; the
   * store is deliberately schema-agnostic so it can back every generation contract identically.
   *
   * The object is sealed content-addressed *before* the request mapping is even attempted, so no
   * mapping can ever point at a partial or absent object. An existing mapping to the same content
   * is a harmless idempotent reseal; a mapping to different content throws
   * `request_result_conflict` rather than ever being overwritten — first success wins.
   */
  async seal(requestKey: string, content: T): Promise<SealedSemanticResult<T>> {
    const contentId = this.contentIdFor(content);
    const canonicalBytes = `${canonicalJson(content)}\n`;

    const objectResult = await publishExclusive(this.objectPath(contentId), canonicalBytes);
    if (objectResult.bytes !== canonicalBytes) {
      throw new SemanticLibraryConflictError(
        `semantic_library_corruption：contentId ${contentId} 已存在但字节不一致——内容寻址对象绝不应发生这种情况`,
      );
    }

    const requestBytes = `${canonicalJson({ requestKey, contentId } satisfies RequestMapping)}\n`;
    const requestResult = await publishExclusive(this.requestPath(requestKey), requestBytes);
    if (!requestResult.won) {
      const existing = JSON.parse(requestResult.bytes) as RequestMapping;
      if (existing.contentId !== contentId) {
        throw new SemanticLibraryConflictError(
          `request_result_conflict：requestKey ${requestKey} 已绑定到 ${existing.contentId}，不能改绑到 ${contentId}`,
        );
      }
      return { contentId: existing.contentId, content: await this.readObject(existing.contentId) };
    }
    return { contentId, content };
  }

  /** Resolves an existing request mapping without generating or sealing anything. */
  async lookup(requestKey: string): Promise<SealedSemanticResult<T> | null> {
    let raw: string;
    try {
      raw = await readFile(this.requestPath(requestKey), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const { contentId } = JSON.parse(raw) as RequestMapping;
    return { contentId, content: await this.readObject(contentId) };
  }

  /** Reads one sealed object and re-verifies its bytes still hash to the id it is stored under. */
  async readObject(contentId: string): Promise<T> {
    const raw = await readFile(this.objectPath(contentId), "utf8");
    const content = JSON.parse(raw) as T;
    if (this.contentIdFor(content) !== contentId) {
      throw new SemanticLibraryConflictError(`semantic_library_corruption：contentId ${contentId} 与其存储字节不一致`);
    }
    return content;
  }
}

export function createSemanticLibraryStore<T>(options: SemanticLibraryStoreOptions): SemanticLibraryStore<T> {
  return new SemanticLibraryStore<T>(options);
}

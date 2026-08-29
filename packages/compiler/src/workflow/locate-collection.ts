import type { CollectionCuration } from "@bkg/schema";
import {
  ActiveCollectionError,
  loadActiveCollectionContext,
  type ActiveCollectionContext,
} from "../collection-storage/active-collection.js";

export class LocateCollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocateCollectionError";
  }
}

export type LocatedCollection = {
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly active: ActiveCollectionContext;
};

/** Resolves exclusively through current.json and verifies the entire sealed predecessor build. */
export async function locateCollection(workspaceRoot: string, target: string): Promise<LocatedCollection> {
  try {
    const active = await loadActiveCollectionContext(workspaceRoot, target);
    return { routeKey: active.routeKey, collection: active.collection, active };
  } catch (error) {
    if (error instanceof ActiveCollectionError) throw new LocateCollectionError(error.message);
    throw error;
  }
}

/** Build-local source inventory used by ordinary update; no global source-manifest fallback. */
export function readActiveSourceInventory(located: LocatedCollection) {
  return {
    collectionId: located.collection.id,
    sourceInputs: located.active.build.manifest.sourceInputs,
    files: located.active.build.manifest.books.map((book) => ({
      relativePath: book.relativePath,
      sha256: book.sourceSha256,
      bookKey: book.bookKey,
      sourceFormat: book.sourceFormat,
      parserProfile: book.parserProfile,
      parserFingerprint: book.parserFingerprint,
    })),
  };
}

/** Compatibility name for callers being migrated; data now comes from the sealed build manifest. */
export async function readAuthoritativeSourceManifest(workspaceRoot: string, collectionId: string) {
  return readActiveSourceInventory(await locateCollection(workspaceRoot, collectionId));
}

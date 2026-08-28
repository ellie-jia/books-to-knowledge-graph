import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { COLLECTION_BUILDS_DIR } from "../paths.js";
import { containedJoin } from "./paths.js";

export function collectionCandidateRoot(workspaceRoot: string, operationId: string): string {
  return containedJoin(workspaceRoot, COLLECTION_BUILDS_DIR, operationId, "candidate");
}

export type CollectionCandidateHandle = {
  readonly absolutePath: string;
  readonly writeBookFile: (bookKey: string, fileName: string, contents: string) => Promise<void>;
  readonly writeCollectionFile: (fileName: string, contents: string) => Promise<void>;
};

async function writeCandidateFile(absolutePath: string, contents: string): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, contents, "utf8");
}

/**
 * One Collection build operation's writable authority candidate. Every semantic write an Agent
 * stage makes during this operation goes through `writeBookFile`/`writeCollectionFile`, which
 * route through `containedJoin` — so a caller-controlled `bookKey`, `routeKey`, or `fileName` can
 * never place a write outside this operation's own candidate, whether by escaping into the
 * shared `curation/` tree or into another Collection's operation.
 */
export async function createCollectionCandidate(
  workspaceRoot: string,
  routeKey: string,
  operationId: string,
): Promise<CollectionCandidateHandle> {
  const candidateRoot = collectionCandidateRoot(workspaceRoot, operationId);
  const authorityRoot = containedJoin(candidateRoot, "authority");
  await mkdir(authorityRoot, { recursive: true });

  return {
    absolutePath: candidateRoot,
    writeBookFile: async (bookKey, fileName, contents) => {
      await writeCandidateFile(containedJoin(authorityRoot, "books", bookKey, fileName), contents);
    },
    writeCollectionFile: async (fileName, contents) => {
      await writeCandidateFile(containedJoin(authorityRoot, "collections", routeKey, fileName), contents);
    },
  };
}

import { canonicalJsonFile } from "../canonical-json.js";
import type { CompileInput } from "../compile-input.js";
import { buildChapterDigestOutputs } from "../emit-chapter-digests.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR } from "../paths.js";
import type { OutputFile } from "../write-outputs.js";
import type { CollectionRuntimeBuild } from "./build-runtime.js";

/**
 * The exact mapping from a compiled `CollectionRuntimeBuild` to dist-shaped output files —
 * mirrors `packages/compiler/src/cli.ts`'s own fixture pipeline, minus `local-sources` (which
 * `materializeActivationCandidate` derives separately, fresh from `library/`) and `identity-next`
 * (cross-build identity-ledger continuity is deliberately deferred — see `direct-activation.ts`'s
 * module doc). Shared by every activation path (legacy direct-activation and the Plan B learning
 * pipeline) so dist shape never silently diverges between them.
 */
export function buildDistOutputFiles(input: CompileInput, runtime: CollectionRuntimeBuild): OutputFile[] {
  const collectionDir = `${DIST_DATA_DIR}/collections/${input.routeKey}`;
  const booksDir = `${collectionDir}/books`;
  return [
    { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(runtime.data.collection) },
    { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(runtime.data.nodes) },
    { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(runtime.data.edges) },
    { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(runtime.data.sources) },
    { path: `${collectionDir}/excerpt-registry.json`, contents: canonicalJsonFile(runtime.data.excerptRegistry) },
    { path: `${collectionDir}/views/overview.json`, contents: canonicalJsonFile(runtime.overview) },
    { path: `${collectionDir}/knowledge-canvas.json`, contents: canonicalJsonFile(runtime.canvas) },
    { path: `${collectionDir}/views/index.json`, contents: canonicalJsonFile(runtime.viewIndex) },
    { path: `${collectionDir}/skill.json`, contents: canonicalJsonFile(runtime.skill.collectionSkillManifest) },
    ...runtime.methodChains.map((chain) => ({
      path: `${collectionDir}/views/${chain.key}.json`,
      contents: canonicalJsonFile(chain),
    })),
    ...runtime.bookRuntimes.map((book) => ({
      path: `${booksDir}/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...input.books.flatMap((book) => [
      ...(book.chapterDigests
        ? [
            {
              path: `${booksDir}/${book.manifest.bookKey}/chapter-coverage.json`,
              contents: canonicalJsonFile(book.chapterDigests.report),
            },
          ]
        : []),
      ...buildChapterDigestOutputs(book).map((digest) => ({
        path: `${booksDir}/${book.manifest.bookKey}/chapter-digests/${digest.chapterKey}.json`,
        contents: canonicalJsonFile(digest.runtime),
      })),
    ]),
    ...runtime.skill.files.map((file) => ({
      path: `${DIST_SKILLS_DIR}/${input.routeKey}/${file.path}`,
      contents: file.contents,
    })),
  ];
}

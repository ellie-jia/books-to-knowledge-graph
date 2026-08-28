/**
 * 三层运行时分区。见规格 §8.7、§10.1。
 * dist/ 是唯一可发布目录，整目录部署安全；local-sources/ 与 dist/ 平级，绝不进入发布包。
 */
export const DIST_DIR = "dist";
export const DIST_DATA_DIR = "dist/data";
export const DIST_SKILLS_DIR = "dist/skills";
export const LOCAL_SOURCES_DIR = "local-sources";
/** identity ledger 候选。只进 staging，权威账本由 D3 原子替换 curation/ 中的对应文件。 */
export const IDENTITY_NEXT_DIR = "identity-next";

export const COMPILED_BOOKS_DIR = "compiled/books";
export const COMPILED_COLLECTIONS_DIR = "compiled/collections";
export const CURATION_BOOKS_DIR = "curation/books";
export const CURATION_COLLECTIONS_DIR = "curation/collections";
export const CHAPTER_DIGESTS_DIR = "chapter-digests";
export const CHAPTER_ANALYSIS_DIR = "chapter-analysis";

/**
 * One Collection build operation's private, writable authority candidate lives below here —
 * `<runId>/candidate/authority/...` — never under the shared `curation/` tree another operation
 * could also be reading or writing. See `collection-storage/build-store.ts`.
 */
export const COLLECTION_BUILDS_DIR = ".work/collection-builds";

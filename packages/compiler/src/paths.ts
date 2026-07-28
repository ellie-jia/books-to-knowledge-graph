/**
 * 三层运行时分区。见规格 §8.7、§10.1。
 * dist/ 是唯一可发布目录，整目录部署安全；local-sources/ 与 dist/ 平级，绝不进入发布包。
 */
export const DIST_DIR = "dist";
export const DIST_DATA_DIR = "dist/data";
export const DIST_SKILLS_DIR = "dist/skills";
export const LOCAL_SOURCES_DIR = "local-sources";

export const COMPILED_BOOKS_DIR = "compiled/books";
export const CURATION_BOOKS_DIR = "curation/books";
export const CURATION_COLLECTIONS_DIR = "curation/collections";

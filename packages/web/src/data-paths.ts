/**
 * 前端只读取 dist/：知识数据来自 dist/data，本地原文来自与 dist 平级的 local-sources。
 * 前端不读取 compiled/、curation/ 或原始书籍。见规格 §8.7。
 */
export const DIST_DATA_BASE = "/data";
export const LOCAL_SOURCES_BASE = "/local-sources";
export const DIST_SKILLS_BASE = "/skills";

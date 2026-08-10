import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import type { CurationSnapshot } from "./load-curation.js";

/**
 * 一个精确 curation 快照的无来源指纹：只覆盖语义数据（Collection 声明、Book Map、
 * connections、锚点 lock、章节 Digest 与覆盖 lock）与身份元数据（sourceSha256、
 * parserFingerprint、Resolver fingerprint、Book Package schema 版本、逐书内容指纹、
 * chapter-analysis 合同指纹），不含机器路径、时间戳、原文或评估结果本身。
 *
 * 章节 Digest 文件发现顺序（目录列举）与其解析后的书内顺序无关，按 chapterKey
 * 重新排序保证指纹不随文件系统枚举顺序漂移；单个 Digest 内部数组（concepts、
 * methods 等）保留作者书写顺序，重排会改变指纹。
 */
export function computeCurationFingerprint(snapshot: CurationSnapshot): string {
  const books = [...snapshot.books]
    .map((book) => ({
      bookKey: book.manifest.bookKey,
      sourceSha256: book.manifest.sourceSha256,
      parserFingerprint: book.manifest.parserFingerprint,
      bookPackageSchemaVersion: book.manifest.bookPackageSchemaVersion,
      bookPackageContentFingerprint: snapshot.bookPackageContentFingerprints[book.manifest.bookKey],
      bookMap: book.bookMap,
      anchorsLock: book.anchorsLock,
      chapterDigests:
        book.chapterDigests?.durable.state === "present"
          ? {
              digests: [...book.chapterDigests.durable.digests].sort((left, right) =>
                left.chapterKey < right.chapterKey ? -1 : left.chapterKey > right.chapterKey ? 1 : 0,
              ),
              lock: book.chapterDigests.durable.lock,
            }
          : null,
    }))
    .sort((left, right) => (left.bookKey < right.bookKey ? -1 : left.bookKey > right.bookKey ? 1 : 0));

  return hashCanonical({
    collection: snapshot.collection,
    curationLock: snapshot.curationLock ?? null,
    books,
    connections: snapshot.connections,
    synthesis: snapshot.synthesis,
    views: snapshot.views,
    anchorResolverFingerprint: snapshot.anchorResolverFingerprint,
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
  });
}

import { hashCanonical } from "../fingerprint.js";
import type { CurationSnapshot } from "./load-curation.js";

/**
 * 一个精确 curation 快照的无来源指纹：只覆盖语义数据（Collection 声明、Book Map、
 * connections、锚点 lock）与身份元数据（sourceSha256、parserFingerprint、
 * Resolver fingerprint、Book Package schema 版本、逐书内容指纹），不含机器路径、
 * 时间戳、原文或评估结果本身。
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
    }))
    .sort((left, right) => (left.bookKey < right.bookKey ? -1 : left.bookKey > right.bookKey ? 1 : 0));

  return hashCanonical({
    collection: snapshot.collection,
    books,
    connections: snapshot.connections,
    synthesis: snapshot.synthesis,
    views: snapshot.views,
    anchorResolverFingerprint: snapshot.anchorResolverFingerprint,
  });
}

import { createHash } from "node:crypto";
import type { BookMap } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

function sha256OfBytes(bytes: string): string {
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

export type CanonicalSourceManifest = {
  readonly schemaVersion: 1;
  readonly bookKey: string;
  readonly bookMapFingerprint: string;
  readonly bookMapFileSha256: string;
  readonly anchorResolverFingerprint: string;
  readonly sources: readonly {
    readonly label: string;
    readonly chapterHint: string;
    readonly rangeHint: string;
    readonly quoteHint: string;
  }[];
};

/**
 * 唯一的 canonical source manifest 构造入口，供 `validate-book --emit-source-manifest`
 * 诊断输出与 `lock-book` 编排器的 lock 输入共用。两处必须逐字节一致，否则诊断文件
 * 与真正送进 Python 的 stdin 字节就会各说各话。只含已预算的 quoteHint 摘录，从不含
 * 完整解析原文。
 */
export function buildCanonicalSourceManifest(
  bookKey: string,
  bookMap: BookMap,
  bookMapFileBytes: string,
  anchorResolverFingerprint: string,
): CanonicalSourceManifest {
  return {
    schemaVersion: 1,
    bookKey,
    bookMapFingerprint: hashCanonical(bookMap),
    bookMapFileSha256: sha256OfBytes(bookMapFileBytes),
    anchorResolverFingerprint,
    sources: Object.entries(bookMap.sources)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([label, declaration]) => ({
        label,
        chapterHint: declaration.chapterHint,
        rangeHint: declaration.rangeHint,
        quoteHint: declaration.quoteHint,
      })),
  };
}

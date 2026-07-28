import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.js";

export function hashCanonical(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalJson(value), "utf8").digest("hex")}`;
}

export type ShardEntry = { readonly path: string; readonly sha256: string };

/** 由稳定排序的章节文件路径与内容 hash 计算，不含生成时间或机器路径。见规格 §8.7。 */
export function computeShardsManifestHash(shards: readonly ShardEntry[]): string {
  const sorted = [...shards]
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((shard) => ({ path: shard.path, sha256: shard.sha256 }));
  return hashCanonical(sorted);
}

export type LocalSourceFingerprintInput = {
  readonly sourceSha256: string;
  readonly parserFingerprint: string;
  readonly bookPackageSchemaVersion: number;
  readonly chaptersHash: string;
  readonly shardsManifestHash: string;
};

/** 逐书版本配对指纹。发布数据与本地来源必须写入同一值。 */
export function computeLocalSourceFingerprint(input: LocalSourceFingerprintInput): string {
  const digest = hashCanonical({
    sourceSha256: input.sourceSha256,
    parserFingerprint: input.parserFingerprint,
    bookPackageSchemaVersion: input.bookPackageSchemaVersion,
    chaptersHash: input.chaptersHash,
    shardsManifestHash: input.shardsManifestHash,
  });
  return `lsrc_${digest.slice("sha256:".length, "sha256:".length + 12)}`;
}

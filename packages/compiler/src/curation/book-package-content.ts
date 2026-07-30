import { createHash } from "node:crypto";
import { hashCanonical } from "../fingerprint.js";

function sha256OfBytes(bytes: string): string {
  return `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
}

export type BookPackageContentBytes = {
  readonly chaptersJsonBytes: string;
  readonly anchorsJsonBytes: string;
  readonly paragraphsJsonlBytes: string;
};

/**
 * 逐书内容指纹：只覆盖 chapters.json / anchors.json / paragraphs.jsonl 的精确字节。
 * 不含 manifest.json（已单独进入 curationFingerprint）与 book-map.yaml（语义数据，同样单独进入）。
 */
export function computeBookPackageContentFingerprint(bytes: BookPackageContentBytes): string {
  return hashCanonical({
    chaptersSha256: sha256OfBytes(bytes.chaptersJsonBytes),
    anchorsSha256: sha256OfBytes(bytes.anchorsJsonBytes),
    paragraphsSha256: sha256OfBytes(bytes.paragraphsJsonlBytes),
  });
}

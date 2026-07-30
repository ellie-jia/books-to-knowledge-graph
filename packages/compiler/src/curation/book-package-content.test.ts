import { describe, expect, it } from "vitest";
import { computeBookPackageContentFingerprint } from "./book-package-content.js";

const base = {
  chaptersJsonBytes: '{"bookKey":"advantage","chapters":[]}',
  anchorsJsonBytes: '{"bookKey":"advantage","anchors":[]}',
  paragraphsJsonlBytes: "",
};

describe("computeBookPackageContentFingerprint", () => {
  it("is deterministic for identical input", () => {
    expect(computeBookPackageContentFingerprint(base)).toBe(
      computeBookPackageContentFingerprint({ ...base }),
    );
  });

  it("matches the sha256: canonical hash shape", () => {
    expect(computeBookPackageContentFingerprint(base)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("changes when chapters.json bytes change", () => {
    const changed = computeBookPackageContentFingerprint({
      ...base,
      chaptersJsonBytes: '{"bookKey":"advantage","chapters":[1]}',
    });
    expect(changed).not.toBe(computeBookPackageContentFingerprint(base));
  });

  it("changes when anchors.json bytes change", () => {
    const changed = computeBookPackageContentFingerprint({
      ...base,
      anchorsJsonBytes: '{"bookKey":"advantage","anchors":[1]}',
    });
    expect(changed).not.toBe(computeBookPackageContentFingerprint(base));
  });

  it("changes when paragraphs.jsonl bytes change", () => {
    const changed = computeBookPackageContentFingerprint({
      ...base,
      paragraphsJsonlBytes: '{"anchorId":"pa_x"}\n',
    });
    expect(changed).not.toBe(computeBookPackageContentFingerprint(base));
  });

  it("is insensitive to which of the three inputs supplied a given byte string", () => {
    // 三个字段独立求哈希，不应该因为把相同字节挪到另一个字段而撞出相同指纹。
    const a = computeBookPackageContentFingerprint({
      chaptersJsonBytes: "same-bytes",
      anchorsJsonBytes: base.anchorsJsonBytes,
      paragraphsJsonlBytes: base.paragraphsJsonlBytes,
    });
    const b = computeBookPackageContentFingerprint({
      chaptersJsonBytes: base.chaptersJsonBytes,
      anchorsJsonBytes: "same-bytes",
      paragraphsJsonlBytes: base.paragraphsJsonlBytes,
    });
    expect(a).not.toBe(b);
  });
});

import { describe, expect, it } from "vitest";
import { planBookUpdate, type PreviousBookPackage } from "./book-change-policy.js";

const previous: PreviousBookPackage = {
  sourceSha256: `sha256:${"a".repeat(64)}`,
  packageId: `pkg_${"1".repeat(64)}`,
};

function sameHash(): string {
  return previous.sourceSha256;
}
function changedHash(): string {
  return `sha256:${"b".repeat(64)}`;
}

describe("planBookUpdate", () => {
  it("reuses the prior package automatically when the hash is unchanged", () => {
    expect(planBookUpdate(previous, sameHash())).toEqual({ action: "reuse", packageId: previous.packageId });
  });

  it("reparses and regenerates the whole book by default when the hash changes", () => {
    expect(planBookUpdate(previous, changedHash())).toEqual({ action: "reparse_and_regenerate" });
  });

  it("keeps the prior package only when keep_previous is explicitly chosen despite a changed hash", () => {
    expect(planBookUpdate(previous, changedHash(), "keep_previous")).toEqual({
      action: "reuse_explicitly",
      packageId: previous.packageId,
    });
  });

  it("treats an unnecessary keep_previous choice as a plain automatic reuse, not an override", () => {
    expect(planBookUpdate(previous, sameHash(), "keep_previous")).toEqual({ action: "reuse", packageId: previous.packageId });
  });

  it("never inspects anything but the complete-file hash — a one-byte change is still a full change", () => {
    const almostIdentical = `sha256:${"a".repeat(63)}b`;
    expect(planBookUpdate(previous, almostIdentical)).toEqual({ action: "reparse_and_regenerate" });
  });
});

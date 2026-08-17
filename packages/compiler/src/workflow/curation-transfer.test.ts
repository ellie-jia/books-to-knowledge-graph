import { describe, expect, it } from "vitest";
import { AGENT_STAGE_ORDER } from "@bkg/schema";
import { assertCurationTransferManifestHash, computeCurationTransferManifest } from "./curation-transfer.js";

describe("curation transfer manifest", () => {
  it("binds every non-chapter stage and the chapter upstream ceiling deterministically", () => {
    const first = computeCurationTransferManifest({
      profile: "standard",
      collectionBookKeys: ["book-a", "book-b"],
      affectedBookKeys: ["book-b", "book-a", "book-a"],
      affectedChapterCount: 8,
      requiredStages: AGENT_STAGE_ORDER,
      knownInputBytesByStage: { "book-maps": 123, connections: 456 },
    });
    const second = computeCurationTransferManifest({
      profile: "standard",
      collectionBookKeys: ["book-a", "book-b"],
      affectedBookKeys: ["book-a", "book-b"],
      affectedChapterCount: 8,
      requiredStages: AGENT_STAGE_ORDER,
      knownInputBytesByStage: { connections: 456, "book-maps": 123 },
    });

    expect(second).toEqual(first);
    expect(first.stages.map((stage) => stage.stage)).toEqual([
      "book-maps",
      "connections",
      "presentations",
      "guides",
      "quality-review",
    ]);
    expect(first.upstreamOutputCeilings[0]?.outputs.map((output) => output.itemCount)).toEqual([8, 2]);
    expect(first.collectionBookKeys).toEqual(["book-a", "book-b"]);
    expect(() => assertCurationTransferManifestHash(first)).not.toThrow();
  });

  it("rejects a content change under the previously confirmed manifest hash", () => {
    const manifest = computeCurationTransferManifest({
      profile: "quick",
      collectionBookKeys: ["book-a"],
      affectedBookKeys: ["book-a"],
      affectedChapterCount: 0,
      requiredStages: ["guides", "quality-review"],
    });
    expect(() => assertCurationTransferManifestHash({
      ...manifest,
      stages: manifest.stages.map((stage) => stage.stage === "guides"
        ? { ...stage, knownInputBytes: stage.knownInputBytes + 1 }
        : stage),
      totals: { ...manifest.totals, knownInputBytes: manifest.totals.knownInputBytes + 1 },
    })).toThrow(/manifestHash/);
  });

  it("requires a non-chapter stage and chapter inventory when chapter analysis is requested", () => {
    expect(() => computeCurationTransferManifest({
      profile: "standard",
      collectionBookKeys: ["book-a"],
      affectedBookKeys: ["book-a"],
      affectedChapterCount: 1,
      requiredStages: ["chapter-digests"],
    })).toThrow(/非章节 stage/);
    expect(() => computeCurationTransferManifest({
      profile: "standard",
      collectionBookKeys: ["book-a"],
      affectedBookKeys: ["book-a"],
      affectedChapterCount: 0,
      requiredStages: ["chapter-digests", "book-maps"],
    })).toThrow(/受影响书籍与章节/);
  });
});

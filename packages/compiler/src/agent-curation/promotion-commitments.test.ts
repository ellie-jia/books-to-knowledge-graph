import { describe, expect, it } from "vitest";
import { hasCompleteAgentPromotionCommitments } from "./promotion-commitments.js";

const HASH = `sha256:${"1".repeat(64)}`;

function subject(committedBookKeys: readonly string[]) {
  return {
    collection: { bookKeys: ["book-a", "book-b"] },
    curationLock: {
      promotionCommitments: committedBookKeys.map((bookKey) => ({
        bookKey,
        assessmentSetHash: HASH,
        finalizationReceiptHash: HASH,
        bookMapHash: HASH,
        digestSetHash: HASH,
      })),
    },
  } as Parameters<typeof hasCompleteAgentPromotionCommitments>[0];
}

describe("hasCompleteAgentPromotionCommitments", () => {
  it("accepts exactly one commitment for every Collection book regardless of order", () => {
    expect(hasCompleteAgentPromotionCommitments(subject(["book-b", "book-a"]))).toBe(true);
  });

  it.each([[[]], [["book-a"]], [["book-a", "book-c"]]])(
    "rejects an absent, partial, or mismatched commitment set: %j",
    (bookKeys) => {
      expect(hasCompleteAgentPromotionCommitments(subject(bookKeys))).toBe(false);
    },
  );
});

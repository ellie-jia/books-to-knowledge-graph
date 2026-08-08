import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("P1-B product contract", () => {
  it("keeps complete chapter coverage separate from the curated graph", async () => {
    const spec = await readFile("docs/product/product-spec.md", "utf8");
    for (const token of [
      "P1-B：全书逐章知识覆盖",
      "ChapterDigest",
      "zeroPromotionReason",
      "generationDecisionHash",
      "digestContractFingerprint",
      "agent_semantic",
      "authority loader 不读取 .work",
      "外部 Agent JSON 大小上限",
      "chapter_input_oversize",
      "36_000",
      "131_072",
      "chapterTransferManifest",
      "chapterTransferEstimate",
      "estimatedInputTokens",
      "estimatedOutputTokens",
      "maxOutputTokens",
      "sourceRefs.max(64)",
      "promotedNodeRefs.max(32)",
      "262_144",
      "16_777_216",
      "requiredConfirmation",
      "skillOutputPath 必须使用规范化后的 workspace-relative path",
      "ambiguous chapter identity",
      "minChapterDigestCoverageRatio",
      "章节、主题和分块都不成为图关系端点",
      "P1-C：通用 Agent 策展",
    ]) {
      expect(spec).toContain(token);
    }
  });

  it("keeps private chapter analysis outside copyright-safe publication", async () => {
    const boundary = await readFile("docs/product/copyright-and-source-boundaries.md", "utf8");
    for (const token of [
      "private chunk request",
      "一次只发送一个有界 chunk",
      "remoteContentConsent",
      "transferUtf8Bytes",
      "estimatedInputTokens",
      "estimatedOutputTokens",
      "one_private_chunk_at_a_time",
      "shownHash",
      "LOCAL",
      "SEND",
      "ChapterDigest 不携带逐字原文",
      "request/completion 不进入发布产物或 Git",
    ]) {
      expect(boundary).toContain(token);
    }
  });
});

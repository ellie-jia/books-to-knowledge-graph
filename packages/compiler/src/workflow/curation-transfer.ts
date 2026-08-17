import {
  curationTransferManifestSchema,
  MAX_CHAPTER_SOURCE_REGISTRY_BYTES,
  MAX_CURATION_STAGE_INPUT_BYTES,
  MAX_DIGEST_TRANSFER_BYTES,
  type AgentStage,
  type CurationProfile,
  type CurationTransferManifest,
  type CurationTransferStage,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

const NON_CHAPTER_STAGES = new Set<CurationTransferStage>(["book-maps", "connections", "presentations", "guides", "quality-review"]);
const OUTPUT_BUDGETS: Record<CurationTransferStage, number> = {
  "book-maps": 8_388_608,
  connections: 4_194_304,
  presentations: 4_194_304,
  guides: 4_194_304,
  "quality-review": 1_048_576,
};
const INPUT_KINDS: Record<CurationTransferStage, CurationTransferManifest["stages"][number]["inputArtifactKinds"]> = {
  "book-maps": ["chapter_digest", "chapter_source_registry", "source_span"],
  connections: ["book_map", "promotion_finalization", "source_span", "theme_documents", "connection_candidates"],
  presentations: ["book_map", "connection"],
  guides: ["book_map", "connection", "presentation", "source_span"],
  "quality-review": ["book_map", "connection", "coverage_report", "curation_lock", "guide", "presentation", "promotion_assessment", "promotion_finalization", "source_span", "theme_documents", "connection_candidates", "connection_disposition_receipt"],
};

export function computeCurationTransferManifest(input: {
  readonly profile: CurationProfile;
  readonly collectionBookKeys: readonly string[];
  readonly affectedBookKeys: readonly string[];
  readonly affectedChapterCount: number;
  readonly requiredStages: readonly AgentStage[];
  readonly knownInputBytesByStage?: Readonly<Partial<Record<CurationTransferStage, number>>>;
}): CurationTransferManifest {
  const collectionBookKeys = [...new Set(input.collectionBookKeys)].sort();
  const affectedBookKeys = [...new Set(input.affectedBookKeys)].sort();
  if (collectionBookKeys.length === 0) throw new Error("curation transfer 需要至少一本 collection 书籍");
  if (affectedBookKeys.some((bookKey) => !collectionBookKeys.includes(bookKey))) throw new Error("affectedBookKeys 必须是 collectionBookKeys 的子集");
  const hasChapterStage = input.requiredStages.includes("chapter-digests");
  if (hasChapterStage && (affectedBookKeys.length === 0 || input.affectedChapterCount < 1)) throw new Error("chapter-digests transfer 需要受影响书籍与章节");
  const upstreamOutputCeilings = hasChapterStage ? [{
    stage: "chapter-digests" as const,
    bookKeys: affectedBookKeys,
    outputs: [
      { kind: "chapter_digest" as const, itemCount: input.affectedChapterCount, maxBytes: input.affectedChapterCount * MAX_DIGEST_TRANSFER_BYTES },
      { kind: "chapter_source_registry" as const, itemCount: affectedBookKeys.length, maxBytes: affectedBookKeys.length * MAX_CHAPTER_SOURCE_REGISTRY_BYTES },
    ],
    maxOutputBytes: input.affectedChapterCount * MAX_DIGEST_TRANSFER_BYTES + affectedBookKeys.length * MAX_CHAPTER_SOURCE_REGISTRY_BYTES,
  }] : [];
  const stages = input.requiredStages.filter((stage): stage is CurationTransferStage => NON_CHAPTER_STAGES.has(stage as CurationTransferStage)).map((stage) => ({
    stage,
    bookKeys: stage === "book-maps" ? affectedBookKeys : collectionBookKeys,
    inputArtifactKinds: [...INPUT_KINDS[stage]].sort(),
    itemCount: (stage === "book-maps" ? affectedBookKeys : collectionBookKeys).length,
    knownInputBytes: input.knownInputBytesByStage?.[stage] ?? 0,
    maxInputBytes: Math.min(MAX_CURATION_STAGE_INPUT_BYTES, 12_582_912),
    maxOutputBytes: OUTPUT_BUDGETS[stage],
  }));
  if (stages.length === 0) throw new Error("curation transfer 至少需要一个非章节 stage");
  const totals = {
    knownInputBytes: stages.reduce((sum, stage) => sum + stage.knownInputBytes, 0),
    maxInputBytes: stages.reduce((sum, stage) => sum + stage.maxInputBytes, 0),
    maxInputTokens: Math.ceil(stages.reduce((sum, stage) => sum + stage.maxInputBytes, 0) / 3),
    maxOutputBytes: stages.reduce((sum, stage) => sum + stage.maxOutputBytes, 0),
    maxOutputTokens: Math.ceil(stages.reduce((sum, stage) => sum + stage.maxOutputBytes, 0) / 3),
  };
  const content = { schemaVersion: 2 as const, profile: input.profile, collectionBookKeys, affectedBookKeys, upstreamOutputCeilings, stages, totals };
  return curationTransferManifestSchema.parse({ ...content, manifestHash: hashCanonical(content) });
}

export function assertCurationTransferManifestHash(manifest: CurationTransferManifest): void {
  const { manifestHash, ...content } = curationTransferManifestSchema.parse(manifest);
  if (hashCanonical(content) !== manifestHash) throw new Error("curationTransferManifest.manifestHash 与内容不一致");
}

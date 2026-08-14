import type { CollectionSkillManifest } from "@bkg/schema/src/collection-skill-manifest.js";

export const SKILL_CAPABILITY_KEYS = [
  "fullChapterKnowledge",
  "authoredReasoningModules",
  "portableSourceQuotes",
  "localSourceResolution",
  "groundedQuestionAnswering",
  "evidenceInsufficiency",
  "crossBookRelations",
  "crossBookComparison",
] as const satisfies readonly (keyof CollectionSkillManifest["capabilities"])[];

export type SkillCapabilityKey = (typeof SKILL_CAPABILITY_KEYS)[number];

export type SkillDeliveryCapability = {
  readonly key: SkillCapabilityKey;
  readonly enabled: boolean;
};

export type SkillDeliveryModel = {
  readonly skillKey: string;
  readonly mode: CollectionSkillManifest["mode"];
  readonly sourceBookCount: number;
  readonly fileCount: number;
  readonly moduleCount: number;
  readonly invocationValue: string;
  readonly capabilities: readonly SkillDeliveryCapability[];
  readonly modules: CollectionSkillManifest["modules"];
};

/**
 * Projects the compiler-authored v4 manifest into the delivery surface. The capability key order
 * is explicit so false values remain visible and the UI never depends on object enumeration.
 */
export function buildSkillDeliveryModel(
  manifest: CollectionSkillManifest,
  formatInvocation: (skillKey: string) => string,
): SkillDeliveryModel {
  return {
    skillKey: manifest.key,
    mode: manifest.mode,
    sourceBookCount: manifest.sourceBookKeys.length,
    fileCount: manifest.files.length,
    moduleCount: manifest.modules.length,
    invocationValue: formatInvocation(manifest.key),
    capabilities: SKILL_CAPABILITY_KEYS.map((key) => ({ key, enabled: manifest.capabilities[key] })),
    modules: manifest.modules,
  };
}

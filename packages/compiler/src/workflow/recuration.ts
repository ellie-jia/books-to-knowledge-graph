import { curationProfileSchema, type CurationProfile } from "@bkg/schema";

export type RecurationClassification = "source_changes" | "no_changes" | "awaiting_recuration_confirmation";

export function classifyRecuration(options: { readonly sourceChanged: boolean; readonly descriptorChanged: boolean; readonly explicitRecurate: boolean }): RecurationClassification {
  if (options.sourceChanged) return "source_changes";
  if (options.descriptorChanged || options.explicitRecurate) return "awaiting_recuration_confirmation";
  return "no_changes";
}

export function assertProfileTransition(from: CurationProfile | null, to: CurationProfile): void {
  curationProfileSchema.parse(to);
  if (from === to) throw new Error("profile 未发生变化；需要显式 --recurate 才能请求同 profile recuration");
}

export function recurationRequiredStages(options: { readonly digestContractChanged: boolean }): readonly string[] {
  return options.digestContractChanged
    ? ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"]
    : ["book-maps", "connections", "presentations", "guides", "quality-review"];
}


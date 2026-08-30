export type RecurationClassification = "source_changes" | "no_changes" | "awaiting_generation_review";

export function classifyRecuration(options: { readonly sourceChanged: boolean; readonly descriptorChanged: boolean; readonly explicitRecurate: boolean }): RecurationClassification {
  if (options.sourceChanged) return "source_changes";
  if (options.descriptorChanged || options.explicitRecurate) return "awaiting_generation_review";
  return "no_changes";
}

export function recurationRequiredStages(options: { readonly digestContractChanged: boolean }): readonly string[] {
  return options.digestContractChanged
    ? ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"]
    : ["book-maps", "connections", "presentations", "guides", "quality-review"];
}

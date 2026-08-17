import {
  bookMapRetrievalQualityDecisionSchema,
  bookMapRetrievalQualityFactsSchema,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES,
  semanticKeySchema,
  type BookMap,
  type BookMapRetrievalQualityDecision,
  type BookMapRetrievalQualityFacts,
} from "@bkg/schema";

export const LARGEST_THEME_NODE_RATIO_LIMIT = 0.6;
/** A focused small book does not benefit from splitting its only theme. */
export const OVERBROAD_MIN_ITEM_COUNT = 8;
export const MIN_UNIQUE_FEATURES = 8;
export const BOILERPLATE_JACCARD = 0.8;
export const BOILERPLATE_MIN_PEERS = 3;
export const TITLE_RESTATEMENT_RATIO = 0.8;
export const MAX_BOILERPLATE_PEER_EXPANSION = 32;

const NORMALIZED_FIELDS = ["type", "title", "summary", "steps", "when_to_use", "limitations"] as const;
type NormalizedField = (typeof NORMALIZED_FIELDS)[number];

function normalizeText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase("und");
}

function removeChapterIdentityNoise(value: string): string {
  return value
    .replace(/第\s*\d+\s*(?:章|节)/gu, " ")
    .replace(/\b(?:chapter|section|ch|sec)\s*0*\d+\b/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalized(value: string): string {
  return removeChapterIdentityNoise(normalizeText(value));
}

function removeLiteralValues(value: string, values: readonly string[]): string {
  let result = value;
  for (const candidate of [...values].sort((left, right) => right.length - left.length)) {
    if (candidate.length > 0) result = result.split(candidate).join(" ");
  }
  return result.replace(/\s+/gu, " ").trim();
}

function itemFieldValues(item: BookMap["items"][number], removeChapterNoise: boolean): Record<NormalizedField, string> {
  const convert = (value: string): string => removeChapterNoise ? normalized(value) : normalizeText(value);
  return {
    type: convert(item.type),
    title: convert(item.title),
    summary: convert(item.summary),
    steps: (item.steps ?? []).map(convert).join(" | "),
    when_to_use: convert(item.when_to_use ?? ""),
    limitations: convert(item.limitations ?? ""),
  };
}

function signature(fields: Record<NormalizedField, string>): string {
  return JSON.stringify(NORMALIZED_FIELDS.map((field) => [field, fields[field]]));
}

function allHanRuns(value: string): string[] {
  return value.match(/[\p{Script=Han}]+/gu) ?? [];
}

/** Extract stable lexical features: words for non-CJK text and bigrams for CJK runs. */
function features(value: string): Set<string> {
  const result = new Set<string>();
  for (const run of allHanRuns(value)) {
    for (let index = 0; index < run.length - 1; index += 1) {
      result.add(run.slice(index, index + 2));
    }
  }
  const withoutHan = value.replace(/[\p{Script=Han}]+/gu, " ");
  for (const token of withoutHan.match(/[\p{L}\p{N}]+/gu) ?? []) result.add(token);
  return result;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) return 1;
  let intersection = 0;
  for (const feature of left) if (right.has(feature)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function numericIdentitySkeleton(value: string): { skeleton: string; identityCount: number } {
  let identityCount = 0;
  const replaceIdentity = (input: string, pattern: RegExp, replacement: string): string => input.replace(pattern, (...args) => {
    identityCount += 1;
    const match = args[0] as string;
    return match.replace(/\d+/gu, replacement);
  });
  let skeleton = normalizeText(value);
  skeleton = replaceIdentity(skeleton, /第\s*\d+\s*(?:章|节)/gu, "#");
  skeleton = replaceIdentity(skeleton, /\b(?:chapter|section|ch|sec)\s*0*\d+\b/giu, "#");
  skeleton = replaceIdentity(skeleton, /(?:主题|议题)\s*0*\d+/gu, "#");
  skeleton = replaceIdentity(skeleton, /\b(?:topic|item|node)\s*0*\d+\b/giu, "#");
  return { skeleton, identityCount };
}

function differsOnlyByNumericIdentity(
  left: Set<string>,
  right: Set<string>,
  leftText: string,
  rightText: string,
): boolean {
  const differences = new Set<string>();
  for (const feature of left) if (!right.has(feature)) differences.add(feature);
  for (const feature of right) if (!left.has(feature)) differences.add(feature);
  if (differences.size === 0 || ![...differences].every((feature) => /^\d+$/u.test(feature))) return false;
  const leftIdentity = numericIdentitySkeleton(leftText);
  const rightIdentity = numericIdentitySkeleton(rightText);
  return leftIdentity.identityCount > 0
    && rightIdentity.identityCount > 0
    && leftIdentity.skeleton === rightIdentity.skeleton;
}

function normalizedFeatureText(value: string): string {
  return normalized(value).replace(/[^\p{L}\p{N}]/gu, "");
}

function normalizedFeatureRatio(summary: string, title: string): number {
  const summaryText = normalizedFeatureText(summary);
  const titleText = normalizedFeatureText(title);
  if (summaryText.length === 0 || titleText.length === 0) return 0;

  const summaryFeatures = features(summaryText);
  const titleFeatures = features(titleText);
  let sharedFeatures = 0;
  for (const feature of summaryFeatures) if (titleFeatures.has(feature)) sharedFeatures += 1;
  const lexicalRatio = ratio(sharedFeatures, summaryFeatures.size);

  // Phrase coverage handles CJK bigrams split by punctuation/whitespace and repeated titles.
  let coveredUnits = 0;
  let searchFrom = 0;
  while (searchFrom < summaryText.length) {
    const matchAt = summaryText.indexOf(titleText, searchFrom);
    if (matchAt < 0) break;
    coveredUnits += titleText.length;
    searchFrom = matchAt + titleText.length;
  }
  return Math.max(lexicalRatio, ratio(coveredUnits, summaryText.length));
}

function featureSignature(value: Set<string>): string {
  return [...value].sort().join("\u0001");
}

export type BookMapRetrievalQualityDecisionValidationInput = {
  readonly facts: unknown;
  readonly flaggedThemeRefs: readonly string[];
  readonly flaggedItemRefs: readonly string[];
  readonly decision: unknown;
};

export type BookMapRetrievalQualityDiagnostics = {
  summaryComparisons: number;
  candidateRefsConsidered: number;
  peerRefsExpanded: number;
};

function validateRefCoverage(label: string, expected: readonly string[], actual: readonly string[]): void {
  const expectedParsed = expected.map((ref) => semanticKeySchema.parse(ref));
  const actualParsed = actual.map((ref) => semanticKeySchema.parse(ref));
  const expectedSet = new Set(expectedParsed);
  const actualSet = new Set(actualParsed);
  if (expectedSet.size !== expectedParsed.length) throw new Error(`${label} flagged refs contain duplicate refs`);
  if (actualSet.size !== actualParsed.length) throw new Error(`${label} reviewed refs contain duplicate refs`);
  const missing = expectedParsed.filter((ref) => !actualSet.has(ref));
  const extra = actualParsed.filter((ref) => !expectedSet.has(ref));
  if (missing.length > 0) throw new Error(`${label} reviewed refs missing coverage: ${missing.join(", ")}`);
  if (extra.length > 0) throw new Error(`${label} reviewed refs contain extra refs: ${extra.join(", ")}`);
}

function addSimilarItemRef(
  refs: Set<string>,
  itemRef: string,
  diagnostics?: BookMapRetrievalQualityDiagnostics,
): void {
  if (refs.has(itemRef)) return;
  refs.add(itemRef);
  if (diagnostics) diagnostics.peerRefsExpanded += 1;
}

/** Validate the focused review response before any recuration transition can proceed. */
export function validateBookMapRetrievalQualityDecision(
  input: BookMapRetrievalQualityDecisionValidationInput,
): BookMapRetrievalQualityDecision {
  const facts = bookMapRetrievalQualityFactsSchema.parse(input.facts);
  if (facts.status !== "review_required") throw new Error("focused review requires review_required facts");
  const decision = bookMapRetrievalQualityDecisionSchema.parse(input.decision);
  if (decision.bookKey !== facts.bookKey) throw new Error("decision bookKey does not match facts bookKey");
  if (input.flaggedThemeRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS) throw new Error("flagged theme refs exceed the review bound");
  if (input.flaggedItemRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS) throw new Error("flagged item refs exceed the review bound");
  validateRefCoverage("theme", input.flaggedThemeRefs, decision.reviewedThemeRefs);
  validateRefCoverage("item", input.flaggedItemRefs, decision.reviewedItemRefs);
  return decision;
}

function chapterIdentities(bookMap: BookMap, item: BookMap["items"][number]): Set<string> {
  const refs = item.sourceRefs.length > 0 ? item.sourceRefs : [item.key];
  return new Set(refs.map((ref) => {
    const chapterHint = bookMap.sources[ref]?.chapterHint;
    return chapterHint ? `chapter:${normalizeText(chapterHint)}` : `source:${ref}`;
  }));
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function differingFields(
  rawFields: readonly Record<NormalizedField, string>[],
): string[] {
  return NORMALIZED_FIELDS.filter((field) => new Set(rawFields.map((entry) => entry[field])).size > 1);
}

/** Compute auditable, deterministic retrieval-risk facts for one Book Map. */
export function computeBookMapRetrievalQuality(
  bookMap: BookMap,
  diagnostics?: BookMapRetrievalQualityDiagnostics,
): BookMapRetrievalQualityFacts {
  if (bookMap.items.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS) {
    throw new RangeError(`Book Map items exceed retrieval-quality maximum of ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS}`);
  }
  if (bookMap.themes.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES) {
    throw new RangeError(`Book Map themes exceed retrieval-quality maximum of ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES}`);
  }
  if (
    bookMap.themes.some((theme) => theme.itemRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS)
    || bookMap.items.some((item) => item.sourceRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS)
  ) {
    throw new RangeError(`Book Map refs exceed retrieval-quality maximum of ${MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS}`);
  }
  const itemCount = bookMap.items.length;
  const themeCount = bookMap.themes.length;
  const itemByKey = new Map(bookMap.items.map((item) => [item.key, item]));
  const themeItemKeys = bookMap.themes.map((theme) => theme.itemRefs.filter((key) => itemByKey.has(key)));
  const largestThemeSize = Math.max(0, ...themeItemKeys.map((keys) => keys.length));
  const largestThemeNodeRatio = ratio(largestThemeSize, itemCount);

  const allChapters = new Set<string>();
  const chaptersByItem = new Map<string, Set<string>>();
  for (const item of bookMap.items) {
    const chapters = chapterIdentities(bookMap, item);
    chaptersByItem.set(item.key, chapters);
    for (const chapter of chapters) allChapters.add(chapter);
  }
  const largestThemeChapterCount = Math.max(0, ...themeItemKeys.map((keys) => {
    const chapters = new Set<string>();
    for (const key of keys) for (const chapter of chaptersByItem.get(key) ?? []) chapters.add(chapter);
    return chapters.size;
  }));
  const largestThemeChapterRatio = ratio(largestThemeChapterCount, allChapters.size);

  const normalizedEntries = bookMap.items.map((item) => ({
    item,
    normalizedFields: itemFieldValues(item, true),
    rawFields: itemFieldValues(item, false),
  }));
  const clustersBySignature = new Map<string, typeof normalizedEntries>();
  for (const entry of normalizedEntries) {
    const key = signature(entry.normalizedFields);
    const cluster = clustersBySignature.get(key) ?? [];
    cluster.push(entry);
    clustersBySignature.set(key, cluster);
  }
  const repeatedNodeClusters = [...clustersBySignature.entries()]
    .filter(([, entries]) => entries.length >= 2)
    .map(([normalizedSignature, entries]) => ({
      itemRefs: entries.map((entry) => entry.item.key).sort(),
      normalizedSignature,
      differingFields: differingFields(entries.map((entry) => entry.rawFields)),
    }))
    .sort((left, right) => left.itemRefs[0]!.localeCompare(right.itemRefs[0]!));

  const bookTitles = [normalized(bookMap.book), normalized(bookMap.short_title)];
  const summaryFeatures = new Map<string, Set<string>>();
  const summaryNumericIdentityTexts = new Map<string, string>();
  const distinctiveFeatureCounts = new Map<string, number>();
  const titleRestatement = new Set<string>();
  for (const entry of normalizedEntries) {
    const summaryWithoutChapter = removeLiteralValues(normalized(entry.item.summary), bookTitles);
    const titleWithoutChapter = removeLiteralValues(normalized(entry.item.title), bookTitles);
    const summaryWithoutTitle = removeLiteralValues(summaryWithoutChapter, [titleWithoutChapter]);
    summaryFeatures.set(entry.item.key, features(summaryWithoutChapter));
    summaryNumericIdentityTexts.set(entry.item.key, removeLiteralValues(normalizeText(entry.item.summary), bookTitles));
    distinctiveFeatureCounts.set(entry.item.key, features(summaryWithoutTitle).size);

    if (titleWithoutChapter.length > 0 && normalizedFeatureRatio(summaryWithoutChapter, titleWithoutChapter) >= TITLE_RESTATEMENT_RATIO) {
      titleRestatement.add(entry.item.key);
    }
  }

  const lowDistinctiveness = new Map<string, { signalCodes: Set<BookMapRetrievalQualityFacts["lowDistinctivenessSummaryItems"][number]["signalCodes"][number]>; similarItemRefs: Set<string> }>();
  const ensureLowDistinctiveness = (itemRef: string) => {
    const existing = lowDistinctiveness.get(itemRef);
    if (existing) return existing;
    const created = { signalCodes: new Set<BookMapRetrievalQualityFacts["lowDistinctivenessSummaryItems"][number]["signalCodes"][number]>(), similarItemRefs: new Set<string>() };
    lowDistinctiveness.set(itemRef, created);
    return created;
  };
  for (const item of bookMap.items) {
    if ((distinctiveFeatureCounts.get(item.key) ?? 0) < MIN_UNIQUE_FEATURES) {
      ensureLowDistinctiveness(item.key).signalCodes.add("too_few_unique_features");
    }
    if (titleRestatement.has(item.key)) ensureLowDistinctiveness(item.key).signalCodes.add("title_only_restatement");
  }

  const exactSummaryGroups = new Map<string, string[]>();
  const exactSummaryGroupSets = new Map<string, Set<string>>();
  const featureIndex = new Map<string, Set<string>>();
  for (const item of bookMap.items) {
    const itemSummary = summaryFeatures.get(item.key) ?? new Set<string>();
    const summaryKey = featureSignature(itemSummary);
    const exactGroup = exactSummaryGroups.get(summaryKey) ?? [];
    exactGroup.push(item.key);
    exactSummaryGroups.set(summaryKey, exactGroup);
    for (const feature of itemSummary) {
      const refs = featureIndex.get(feature) ?? new Set<string>();
      refs.add(item.key);
      featureIndex.set(feature, refs);
    }
  }
  const boilerplatePeersByItem = new Map<string, readonly string[]>();
  for (const [summaryKey, refs] of exactSummaryGroups) {
    const sortedRefs = [...refs].sort();
    const refSet = new Set(sortedRefs);
    exactSummaryGroupSets.set(summaryKey, refSet);
    if (sortedRefs.length - 1 < BOILERPLATE_MIN_PEERS) continue;
    const expansion = Math.min(MAX_BOILERPLATE_PEER_EXPANSION, sortedRefs.length - 1);
    for (let index = 0; index < sortedRefs.length; index += 1) {
      const peers: string[] = [];
      for (let offset = 1; offset <= expansion; offset += 1) {
        peers.push(sortedRefs[(index + offset) % sortedRefs.length]!);
      }
      boilerplatePeersByItem.set(sortedRefs[index]!, peers);
    }
  }

  for (const item of bookMap.items) {
    const itemSummary = summaryFeatures.get(item.key) ?? new Set<string>();
    const summaryKey = featureSignature(itemSummary);
    const exactGroupSet = exactSummaryGroupSets.get(summaryKey) ?? new Set<string>();
    const peers = new Set(boilerplatePeersByItem.get(item.key) ?? []);
    // Exact groups are already classified and expanded above; never walk their postings.
    if (peers.size === 0) {
      const candidates = new Set<string>();
      const sortedFeatures = [...itemSummary].sort();
      for (const feature of sortedFeatures) {
        for (const ref of featureIndex.get(feature) ?? []) candidates.add(ref);
      }
      for (const otherKey of candidates) {
        if (otherKey === item.key || exactGroupSet.has(otherKey)) continue;
        diagnostics && (diagnostics.candidateRefsConsidered += 1);
        const otherSummary = summaryFeatures.get(otherKey) ?? new Set<string>();
        const otherSummaryText = summaryNumericIdentityTexts.get(otherKey) ?? "";
        diagnostics && (diagnostics.summaryComparisons += 1);
        if (
          jaccard(itemSummary, otherSummary) >= BOILERPLATE_JACCARD
          && !differsOnlyByNumericIdentity(
            itemSummary,
            otherSummary,
            summaryNumericIdentityTexts.get(item.key) ?? "",
            otherSummaryText,
          )
        ) peers.add(otherKey);
      }
    }
    if (peers.size >= BOILERPLATE_MIN_PEERS) {
      const entry = ensureLowDistinctiveness(item.key);
      entry.signalCodes.add("repeated_boilerplate");
      for (const peer of peers) addSimilarItemRef(entry.similarItemRefs, peer, diagnostics);
    }
  }

  for (const cluster of repeatedNodeClusters) {
    const sortedRefs = [...cluster.itemRefs].sort();
    const indexByRef = new Map(sortedRefs.map((itemRef, index) => [itemRef, index]));
    const expansion = Math.min(MAX_BOILERPLATE_PEER_EXPANSION, sortedRefs.length - 1);
    for (const itemRef of cluster.itemRefs) {
      const entry = lowDistinctiveness.get(itemRef);
      if (!entry) continue;
      const index = indexByRef.get(itemRef);
      if (index === undefined) continue;
      for (let offset = 1; offset <= expansion; offset += 1) {
        addSimilarItemRef(entry.similarItemRefs, sortedRefs[(index + offset) % sortedRefs.length]!, diagnostics);
      }
    }
  }

  const lowDistinctivenessSummaryItems = [...lowDistinctiveness.entries()]
    .map(([itemRef, entry]) => ({
      itemRef,
      signalCodes: [...entry.signalCodes],
      similarItemRefs: [...entry.similarItemRefs].sort(),
    }))
    .sort((left, right) => left.itemRef.localeCompare(right.itemRef));
  const overbroad = itemCount >= OVERBROAD_MIN_ITEM_COUNT && largestThemeNodeRatio > LARGEST_THEME_NODE_RATIO_LIMIT;
  return {
    bookKey: bookMap.book,
    themeCount,
    itemCount,
    largestThemeNodeRatio,
    largestThemeChapterRatio,
    repeatedNodeClusters,
    lowDistinctivenessSummaryItems,
    status: overbroad || repeatedNodeClusters.length > 0 || lowDistinctivenessSummaryItems.length > 0
      ? "review_required"
      : "pass",
  };
}

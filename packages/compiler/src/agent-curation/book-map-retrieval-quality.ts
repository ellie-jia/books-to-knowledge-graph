import type { BookMap, BookMapRetrievalQualityFacts } from "@bkg/schema";

export const LARGEST_THEME_NODE_RATIO_LIMIT = 0.6;
/** A focused small book does not benefit from splitting its only theme. */
export const OVERBROAD_MIN_ITEM_COUNT = 8;
export const MIN_UNIQUE_FEATURES = 8;
export const BOILERPLATE_JACCARD = 0.8;
export const BOILERPLATE_MIN_PEERS = 3;
export const TITLE_RESTATEMENT_RATIO = 0.8;

const NORMALIZED_FIELDS = ["type", "title", "summary", "steps", "when_to_use", "limitations"] as const;
type NormalizedField = (typeof NORMALIZED_FIELDS)[number];

function normalizeText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase("und");
}

function removeChapterIdentityNoise(value: string): string {
  return value
    .replace(/第\s*\d+\s*章/gu, " ")
    .replace(/\bchapter\s*\d+\b/gu, " ")
    .replace(/\bch(?:apter)?\s*0*\d+\b/gu, " ")
    .replace(/\b(?:chapter|chap)\s*\d+\b/gu, " ")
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

function contentUnitCount(value: string): number {
  return [...value].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
}

function differsOnlyByNumericIdentity(left: Set<string>, right: Set<string>): boolean {
  const differences = new Set<string>();
  for (const feature of left) if (!right.has(feature)) differences.add(feature);
  for (const feature of right) if (!left.has(feature)) differences.add(feature);
  return differences.size > 0 && [...differences].every((feature) => /^\d+$/u.test(feature));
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
export function computeBookMapRetrievalQuality(bookMap: BookMap): BookMapRetrievalQualityFacts {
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
  const distinctiveFeatureCounts = new Map<string, number>();
  const titleRestatement = new Set<string>();
  for (const entry of normalizedEntries) {
    const summaryWithoutChapter = removeLiteralValues(normalized(entry.item.summary), bookTitles);
    const titleWithoutChapter = removeLiteralValues(normalized(entry.item.title), bookTitles);
    const summaryWithoutTitle = removeLiteralValues(summaryWithoutChapter, [titleWithoutChapter]);
    summaryFeatures.set(entry.item.key, features(summaryWithoutChapter));
    distinctiveFeatureCounts.set(entry.item.key, features(summaryWithoutTitle).size);

    if (titleWithoutChapter.length > 0 && summaryWithoutChapter.includes(titleWithoutChapter)) {
      const remaining = summaryWithoutChapter.split(titleWithoutChapter).join(" ").trim();
      const remainingFeatureRatio = Math.min(
        ratio(features(remaining).size, Math.max(features(summaryWithoutChapter).size, 1)),
        ratio(contentUnitCount(remaining), Math.max(contentUnitCount(summaryWithoutChapter), 1)),
      );
      if (remainingFeatureRatio <= 1 - TITLE_RESTATEMENT_RATIO + Number.EPSILON) titleRestatement.add(entry.item.key);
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

  for (const item of bookMap.items) {
    const peers: string[] = [];
    const itemSummary = summaryFeatures.get(item.key) ?? new Set<string>();
    for (const other of bookMap.items) {
      if (other.key === item.key) continue;
      const otherSummary = summaryFeatures.get(other.key) ?? new Set<string>();
      if (
        jaccard(itemSummary, otherSummary) >= BOILERPLATE_JACCARD
        && !differsOnlyByNumericIdentity(itemSummary, otherSummary)
      ) peers.push(other.key);
    }
    if (peers.length >= BOILERPLATE_MIN_PEERS) {
      const entry = ensureLowDistinctiveness(item.key);
      entry.signalCodes.add("repeated_boilerplate");
      for (const peer of peers) entry.similarItemRefs.add(peer);
    }
  }

  for (const cluster of repeatedNodeClusters) {
    for (const itemRef of cluster.itemRefs) {
      const entry = lowDistinctiveness.get(itemRef);
      if (!entry) continue;
      for (const peer of cluster.itemRefs) if (peer !== itemRef) entry.similarItemRefs.add(peer);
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

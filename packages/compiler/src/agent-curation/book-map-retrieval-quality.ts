import {
  bookMapRetrievalQualityDecisionSchema,
  bookMapRetrievalQualityFactsSchema,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_SOURCES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES,
  MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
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

export type BookMapRetrievalQualityInputLimitCode =
  | "semantic_ref_too_large"
  | "semantic_refs_total_too_large"
  | "normalized_signature_too_large"
  | "normalized_signatures_total_too_large"
  | "book_map_field_too_large"
  | "book_map_fields_total_too_large"
  | "book_map_summaries_total_too_large"
  | "book_map_items_total_too_large"
  | "review_reasons_too_large";

export class BookMapRetrievalQualityInputLimitError extends RangeError {
  readonly code: BookMapRetrievalQualityInputLimitCode;
  readonly path: readonly (string | number)[];
  readonly actualBytes: number;
  readonly limitBytes: number;

  constructor(
    code: BookMapRetrievalQualityInputLimitCode,
    path: readonly (string | number)[],
    actualBytes: number,
    limitBytes: number,
  ) {
    super(`${code} at ${path.join(".")}: ${actualBytes} UTF-8 bytes exceeds ${limitBytes}`);
    this.name = "BookMapRetrievalQualityInputLimitError";
    this.code = code;
    this.path = path;
    this.actualBytes = actualBytes;
    this.limitBytes = limitBytes;
  }
}

const NORMALIZED_FIELDS = ["type", "title", "summary", "steps", "when_to_use", "limitations"] as const;
type NormalizedField = (typeof NORMALIZED_FIELDS)[number];

function normalizeText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase("und");
}

export function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function removeLiteralValues(value: string, values: readonly string[]): string {
  let result = value;
  for (const candidate of [...values].sort((left, right) => right.length - left.length || compareCodePoints(left, right))) {
    if (candidate.length === 0) continue;
    if (/\p{Script=Han}/u.test(candidate)) {
      result = result.split(candidate).join(" ");
      continue;
    }
    const tokenPattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(candidate)}(?![\\p{L}\\p{N}])`, "gu");
    result = result.replace(tokenPattern, " ");
  }
  return result.replace(/\s+/gu, " ").trim();
}

type ByteField = { readonly value: string; readonly path: readonly (string | number)[] };

function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function enforceByteField(field: ByteField, code: BookMapRetrievalQualityInputLimitCode): number {
  const actualBytes = utf8Bytes(field.value);
  if (actualBytes > MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE) {
    throw new BookMapRetrievalQualityInputLimitError(
      code,
      field.path,
      actualBytes,
      MAX_BOOK_MAP_RETRIEVAL_QUALITY_UTF8_BYTES_PER_VALUE,
    );
  }
  return actualBytes;
}

class RunningUtf8Budget {
  private totalBytes = 0;

  constructor(
    private readonly code: BookMapRetrievalQualityInputLimitCode,
    private readonly limitBytes: number,
  ) {}

  add(bytes: number, path: readonly (string | number)[]): void {
    this.totalBytes += bytes;
    if (this.totalBytes > this.limitBytes) {
      throw new BookMapRetrievalQualityInputLimitError(this.code, path, this.totalBytes, this.limitBytes);
    }
  }
}

function enforceArrayMax(value: unknown, path: readonly (string | number)[], maximum: number, label: string): void {
  if (Array.isArray(value) && value.length > maximum) {
    throw new RangeError(`${label} at ${path.join(".")} exceeds maximum of ${maximum}`);
  }
}

function enforceRecordMax(value: unknown, path: readonly (string | number)[], maximum: number, label: string): void {
  const record = recordValue(value);
  if (!record) return;
  let count = 0;
  for (const key in record) {
    if (!Object.prototype.propertyIsEnumerable.call(record, key)) continue;
    count += 1;
    if (count > maximum) throw new RangeError(`${label} at ${path.join(".")} exceeds maximum of ${maximum}`);
  }
}

function addRawRef(value: unknown, path: readonly (string | number)[], budget: RunningUtf8Budget): void {
  if (typeof value !== "string") return;
  const field = { value, path };
  const bytes = enforceByteField(field, "semantic_ref_too_large");
  budget.add(bytes, path);
}

function addRawRefArray(value: unknown, path: readonly (string | number)[], budget: RunningUtf8Budget): void {
  if (!Array.isArray(value)) return;
  for (const [index, ref] of value.entries()) {
    addRawRef(ref, [...path, index], budget);
  }
}

function validateDecisionInputByteBudget(input: BookMapRetrievalQualityDecisionValidationInput): void {
  const refs = new RunningUtf8Budget("semantic_refs_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES);
  enforceArrayMax(input.flaggedThemeRefs, ["flaggedThemeRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "flaggedThemeRefs");
  enforceArrayMax(input.flaggedItemRefs, ["flaggedItemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "flaggedItemRefs");
  addRawRefArray(input.flaggedThemeRefs, ["flaggedThemeRefs"], refs);
  addRawRefArray(input.flaggedItemRefs, ["flaggedItemRefs"], refs);

  const decision = recordValue(input.decision);
  enforceArrayMax(decision?.reviewedThemeRefs, ["decision", "reviewedThemeRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "reviewedThemeRefs");
  enforceArrayMax(decision?.reviewedItemRefs, ["decision", "reviewedItemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "reviewedItemRefs");
  enforceArrayMax(decision?.reasons, ["decision", "reasons"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REASONS, "reasons");
  if (typeof decision?.bookKey === "string") {
    addRawRef(decision.bookKey, ["decision", "bookKey"], refs);
  }
  addRawRefArray(decision?.reviewedThemeRefs, ["decision", "reviewedThemeRefs"], refs);
  addRawRefArray(decision?.reviewedItemRefs, ["decision", "reviewedItemRefs"], refs);

  const facts = recordValue(input.facts);
  if (typeof facts?.bookKey === "string") {
    addRawRef(facts.bookKey, ["facts", "bookKey"], refs);
  }
  enforceArrayMax(facts?.flaggedThemeRefs, ["facts", "flaggedThemeRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "flaggedThemeRefs");
  enforceArrayMax(facts?.flaggedItemRefs, ["facts", "flaggedItemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "flaggedItemRefs");
  addRawRefArray(facts?.flaggedThemeRefs, ["facts", "flaggedThemeRefs"], refs);
  addRawRefArray(facts?.flaggedItemRefs, ["facts", "flaggedItemRefs"], refs);
  enforceArrayMax(facts?.repeatedNodeClusters, ["facts", "repeatedNodeClusters"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_CLUSTERS, "repeatedNodeClusters");
  enforceArrayMax(facts?.lowDistinctivenessSummaryItems, ["facts", "lowDistinctivenessSummaryItems"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS, "lowDistinctivenessSummaryItems");
  const signatures = new RunningUtf8Budget("normalized_signatures_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES);
  if (Array.isArray(facts?.repeatedNodeClusters)) {
    for (const [clusterIndex, clusterValue] of facts.repeatedNodeClusters.entries()) {
      const cluster = recordValue(clusterValue);
      enforceArrayMax(cluster?.itemRefs, ["facts", "repeatedNodeClusters", clusterIndex, "itemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "cluster itemRefs");
      enforceArrayMax(cluster?.differingFields, ["facts", "repeatedNodeClusters", clusterIndex, "differingFields"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_FIELDS, "differingFields");
      addRawRefArray(cluster?.itemRefs, ["facts", "repeatedNodeClusters", clusterIndex, "itemRefs"], refs);
      if (typeof cluster?.normalizedSignature === "string") {
        const field = { value: cluster.normalizedSignature, path: ["facts", "repeatedNodeClusters", clusterIndex, "normalizedSignature"] };
        const bytes = enforceByteField(field, "normalized_signature_too_large");
        signatures.add(bytes, field.path);
      }
    }
  }
  if (Array.isArray(facts?.lowDistinctivenessSummaryItems)) {
    for (const [itemIndex, itemValue] of facts.lowDistinctivenessSummaryItems.entries()) {
      const item = recordValue(itemValue);
      enforceArrayMax(item?.signalCodes, ["facts", "lowDistinctivenessSummaryItems", itemIndex, "signalCodes"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_SIGNAL_CODES, "signalCodes");
      enforceArrayMax(item?.similarItemRefs, ["facts", "lowDistinctivenessSummaryItems", itemIndex, "similarItemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "similarItemRefs");
      addRawRef(item?.itemRef, ["facts", "lowDistinctivenessSummaryItems", itemIndex, "itemRef"], refs);
      addRawRefArray(item?.similarItemRefs, ["facts", "lowDistinctivenessSummaryItems", itemIndex, "similarItemRefs"], refs);
    }
  }

  const reasons = new RunningUtf8Budget("review_reasons_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_REASON_BYTES);
  if (Array.isArray(decision?.reasons)) {
    for (const [index, reason] of decision.reasons.entries()) {
      if (typeof reason !== "string") continue;
      const field = { value: reason, path: ["decision", "reasons", index] };
      const bytes = enforceByteField(field, "review_reasons_too_large");
      reasons.add(bytes, field.path);
    }
  }
}

function enforceBookMapStructuralLimits(bookMap: BookMap): void {
  enforceArrayMax(bookMap.items, ["items"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_ITEMS, "items");
  enforceArrayMax(bookMap.themes, ["themes"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_THEMES, "themes");
  enforceRecordMax(bookMap.sources, ["sources"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_SOURCES, "sources");
  for (const [themeIndex, theme] of bookMap.themes.entries()) {
    enforceArrayMax(theme.sourceRefs, ["themes", themeIndex, "sourceRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "theme sourceRefs");
    enforceArrayMax(theme.itemRefs, ["themes", themeIndex, "itemRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "theme itemRefs");
  }
  for (const [itemIndex, item] of bookMap.items.entries()) {
    enforceArrayMax(item.sourceRefs, ["items", itemIndex, "sourceRefs"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS, "item sourceRefs");
    enforceArrayMax(item.steps, ["items", itemIndex, "steps"], MAX_BOOK_MAP_RETRIEVAL_QUALITY_STEPS, "steps");
  }
}

type FieldCategories = {
  readonly item?: boolean;
  readonly ref?: boolean;
  readonly summary?: boolean;
};

function validateBookMapInputByteBudget(bookMap: BookMap): void {
  const allBudget = new RunningUtf8Budget("book_map_fields_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES);
  const summaryBudget = new RunningUtf8Budget("book_map_summaries_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_SUMMARY_BYTES);
  const itemBudget = new RunningUtf8Budget("book_map_items_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_ITEM_BYTES);
  const refBudget = new RunningUtf8Budget("semantic_refs_total_too_large", MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES);
  const addField = (field: ByteField, categories: FieldCategories = {}): void => {
    const bytes = enforceByteField(field, categories.ref ? "semantic_ref_too_large" : "book_map_field_too_large");
    if (categories.summary) summaryBudget.add(bytes, field.path);
    if (categories.item) itemBudget.add(bytes, field.path);
    if (categories.ref) refBudget.add(bytes, field.path);
    allBudget.add(bytes, field.path);
  };

  addField({ value: bookMap.book, path: ["book"] });
  addField({ value: bookMap.short_title, path: ["short_title"] });
  addField({ value: bookMap.focus_summary, path: ["focus_summary"] }, { summary: true });
  for (const [sourceKey, source] of Object.entries(bookMap.sources)) {
    addField({ value: sourceKey, path: ["sources", sourceKey] }, { ref: true });
    addField({ value: source.chapterHint, path: ["sources", sourceKey, "chapterHint"] });
    addField({ value: source.rangeHint, path: ["sources", sourceKey, "rangeHint"] });
    addField({ value: source.quoteHint, path: ["sources", sourceKey, "quoteHint"] });
  }
  for (const [themeIndex, theme] of bookMap.themes.entries()) {
    addField({ value: theme.key, path: ["themes", themeIndex, "key"] }, { ref: true });
    addField({ value: theme.title, path: ["themes", themeIndex, "title"] });
    addField({ value: theme.summary, path: ["themes", themeIndex, "summary"] }, { summary: true });
    for (const [refIndex, ref] of theme.sourceRefs.entries()) addField({ value: ref, path: ["themes", themeIndex, "sourceRefs", refIndex] }, { ref: true });
    for (const [refIndex, ref] of theme.itemRefs.entries()) addField({ value: ref, path: ["themes", themeIndex, "itemRefs", refIndex] }, { ref: true });
  }
  for (const [itemIndex, item] of bookMap.items.entries()) {
    addField({ value: item.key, path: ["items", itemIndex, "key"] }, { item: true, ref: true });
    addField({ value: item.type, path: ["items", itemIndex, "type"] }, { item: true });
    addField({ value: item.title, path: ["items", itemIndex, "title"] }, { item: true });
    addField({ value: item.summary, path: ["items", itemIndex, "summary"] }, { item: true, summary: true });
    for (const [refIndex, ref] of item.sourceRefs.entries()) addField({ value: ref, path: ["items", itemIndex, "sourceRefs", refIndex] }, { item: true, ref: true });
    if (item.details !== undefined) addField({ value: item.details, path: ["items", itemIndex, "details"] }, { item: true });
    for (const [stepIndex, step] of (item.steps ?? []).entries()) addField({ value: step, path: ["items", itemIndex, "steps", stepIndex] }, { item: true });
    if (item.when_to_use !== undefined) addField({ value: item.when_to_use, path: ["items", itemIndex, "when_to_use"] }, { item: true });
    if (item.limitations !== undefined) addField({ value: item.limitations, path: ["items", itemIndex, "limitations"] }, { item: true });
  }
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

function signature(fields: Record<NormalizedField, string>, itemRef: string): string {
  const value = JSON.stringify(NORMALIZED_FIELDS.map((field) => [field, fields[field]]));
  enforceByteField(
    { value, path: ["items", itemRef, "normalizedSignature"] },
    "normalized_signature_too_large",
  );
  return value;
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
  return [...value].sort(compareCodePoints).join("\u0001");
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
  validateDecisionInputByteBudget(input);
  const facts = bookMapRetrievalQualityFactsSchema.parse(input.facts);
  if (facts.status !== "review_required") throw new Error("focused review requires review_required facts");
  if (facts.flaggedThemeRefs.length === 0 && facts.flaggedItemRefs.length === 0) {
    throw new Error("review_required facts must contain flagged refs");
  }
  const decision = bookMapRetrievalQualityDecisionSchema.parse(input.decision);
  if (decision.bookKey !== facts.bookKey) throw new Error("decision bookKey does not match facts bookKey");
  if (input.flaggedThemeRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS) throw new Error("flagged theme refs exceed the review bound");
  if (input.flaggedItemRefs.length > MAX_BOOK_MAP_RETRIEVAL_QUALITY_REFS) throw new Error("flagged item refs exceed the review bound");
  validateRefCoverage("theme facts", facts.flaggedThemeRefs, input.flaggedThemeRefs);
  validateRefCoverage("item facts", facts.flaggedItemRefs, input.flaggedItemRefs);
  validateRefCoverage("theme decision", facts.flaggedThemeRefs, decision.reviewedThemeRefs);
  validateRefCoverage("item decision", facts.flaggedItemRefs, decision.reviewedItemRefs);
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
): BookMapRetrievalQualityFacts["repeatedNodeClusters"][number]["differingFields"] {
  return NORMALIZED_FIELDS.filter((field) => new Set(rawFields.map((entry) => entry[field])).size > 1);
}

/** Compute auditable, deterministic retrieval-risk facts for one Book Map. */
export function computeBookMapRetrievalQuality(
  bookMap: BookMap,
  diagnostics?: BookMapRetrievalQualityDiagnostics,
): BookMapRetrievalQualityFacts {
  enforceBookMapStructuralLimits(bookMap);
  validateBookMapInputByteBudget(bookMap);
  const itemCount = bookMap.items.length;
  const themeCount = bookMap.themes.length;
  const outputRefBudget = new RunningUtf8Budget(
    "semantic_refs_total_too_large",
    MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES,
  );
  const addOutputRef = (value: string, path: readonly (string | number)[]): void => {
    const bytes = enforceByteField({ value, path }, "semantic_ref_too_large");
    outputRefBudget.add(bytes, path);
  };
  addOutputRef(bookMap.book, ["bookKey"]);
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
    const key = signature(entry.normalizedFields, entry.item.key);
    const cluster = clustersBySignature.get(key) ?? [];
    cluster.push(entry);
    clustersBySignature.set(key, cluster);
  }
  const generatedSignatureBudget = new RunningUtf8Budget(
    "normalized_signatures_total_too_large",
    MAX_BOOK_MAP_RETRIEVAL_QUALITY_TOTAL_UTF8_BYTES,
  );
  const repeatedNodeClusters = [...clustersBySignature.entries()]
    .filter(([, entries]) => entries.length >= 2)
    .map(([normalizedSignature, entries], clusterIndex) => {
      const signatureField = { value: normalizedSignature, path: ["repeatedNodeClusters", clusterIndex, "normalizedSignature"] };
      generatedSignatureBudget.add(utf8Bytes(signatureField.value), signatureField.path);
      const itemRefs = entries.map((entry) => entry.item.key).sort(compareCodePoints);
      for (const [itemIndex, itemRef] of itemRefs.entries()) {
        addOutputRef(itemRef, ["repeatedNodeClusters", clusterIndex, "itemRefs", itemIndex]);
      }
      return {
        itemRefs,
        normalizedSignature,
        differingFields: differingFields(entries.map((entry) => entry.rawFields)),
      };
    })
    .sort((left, right) => compareCodePoints(left.itemRefs[0]!, right.itemRefs[0]!));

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
    const sortedRefs = [...refs].sort(compareCodePoints);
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
      const sortedFeatures = [...itemSummary].sort(compareCodePoints);
      for (const feature of sortedFeatures) {
        for (const ref of featureIndex.get(feature) ?? []) candidates.add(ref);
      }
      for (const otherKey of candidates) {
        if (otherKey === item.key || exactGroupSet.has(otherKey)) continue;
        if (diagnostics) diagnostics.candidateRefsConsidered += 1;
        const otherSummary = summaryFeatures.get(otherKey) ?? new Set<string>();
        const otherSummaryText = summaryNumericIdentityTexts.get(otherKey) ?? "";
        if (diagnostics) diagnostics.summaryComparisons += 1;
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
    const sortedRefs = [...cluster.itemRefs].sort(compareCodePoints);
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
    .map(([itemRef, entry], itemIndex) => {
      const similarItemRefs = [...entry.similarItemRefs].sort(compareCodePoints);
      addOutputRef(itemRef, ["lowDistinctivenessSummaryItems", itemIndex, "itemRef"]);
      for (const [similarIndex, similarItemRef] of similarItemRefs.entries()) {
        addOutputRef(similarItemRef, ["lowDistinctivenessSummaryItems", itemIndex, "similarItemRefs", similarIndex]);
      }
      return {
        itemRef,
        signalCodes: [...entry.signalCodes],
        similarItemRefs,
      };
    })
    .sort((left, right) => compareCodePoints(left.itemRef, right.itemRef));
  const overbroad = itemCount >= OVERBROAD_MIN_ITEM_COUNT && largestThemeNodeRatio > LARGEST_THEME_NODE_RATIO_LIMIT;
  const flaggedItemRefSet = new Set(lowDistinctiveness.keys());
  for (const cluster of repeatedNodeClusters) for (const itemRef of cluster.itemRefs) flaggedItemRefSet.add(itemRef);
  const flaggedThemeRefSet = new Set<string>();
  for (const [themeIndex, itemRefs] of themeItemKeys.entries()) {
    const themeIsOverbroad = itemCount >= OVERBROAD_MIN_ITEM_COUNT
      && ratio(itemRefs.length, itemCount) > LARGEST_THEME_NODE_RATIO_LIMIT;
    const themeHasFlaggedItem = itemRefs.some((itemRef) => flaggedItemRefSet.has(itemRef));
    if (themeIsOverbroad || themeHasFlaggedItem) flaggedThemeRefSet.add(bookMap.themes[themeIndex]!.key);
  }
  const flaggedThemeRefs = [...flaggedThemeRefSet].sort(compareCodePoints);
  const flaggedItemRefs = [...flaggedItemRefSet].sort(compareCodePoints);
  for (const [index, itemRef] of flaggedThemeRefs.entries()) addOutputRef(itemRef, ["flaggedThemeRefs", index]);
  for (const [index, itemRef] of flaggedItemRefs.entries()) addOutputRef(itemRef, ["flaggedItemRefs", index]);
  const facts = {
    bookKey: bookMap.book,
    themeCount,
    itemCount,
    flaggedThemeRefs,
    flaggedItemRefs,
    largestThemeNodeRatio,
    largestThemeChapterRatio,
    repeatedNodeClusters,
    lowDistinctivenessSummaryItems,
    status: overbroad || repeatedNodeClusters.length > 0 || lowDistinctivenessSummaryItems.length > 0
      ? "review_required"
      : "pass",
  };
  return bookMapRetrievalQualityFactsSchema.parse(facts);
}

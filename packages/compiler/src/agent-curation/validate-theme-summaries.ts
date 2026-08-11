import {
  themeSummaryAssessmentFileSchema,
  type BookMap,
  type ThemeSummaryAssessmentEntry,
  type ThemeSummaryAssessmentFile,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { normalizeForMatching } from "../curation/load-curation.js";

const MIN_QUOTE_OVERLAP_GRAPHEMES = 8;

export type ThemeSummaryValidationInput = {
  readonly affectedBookMaps: ReadonlyMap<string, BookMap> | Readonly<Record<string, BookMap>>;
  readonly assessment: unknown;
};

export type ThemeSummaryValidationResult = {
  readonly assessment: ThemeSummaryAssessmentFile;
  readonly entries: readonly ThemeSummaryAssessmentEntry[];
};

function mapEntries(input: ThemeSummaryValidationInput): Array<[string, BookMap]> {
  if (input.affectedBookMaps instanceof Map) return [...input.affectedBookMaps.entries()];
  return Object.entries(input.affectedBookMaps);
}

function entryKey(bookKey: string, themeKey: string): string {
  return `${bookKey}\u0000${themeKey}`;
}

function graphemes(value: string): string[] {
  return [...new Intl.Segmenter("und", { granularity: "grapheme" }).segment(value)]
    .map((segment) => segment.segment);
}

/**
 * Detect copied portable-quote fragments after the same NFKC, punctuation and whitespace
 * normalization used by source matching. Short quote hints require a complete match; longer hints
 * are rejected when notes contain any contiguous eight-grapheme fragment.
 */
function containsPortableQuoteOverlap(notes: string, quoteHint: string): boolean {
  // Whitespace is layout, not evidence content. Remove it after the shared source-matching
  // normalization so inserted line breaks or spacing cannot disguise copied source text.
  const normalizedNotes = normalizeForMatching(notes).replace(/\s+/gu, "");
  const normalizedQuote = normalizeForMatching(quoteHint).replace(/\s+/gu, "");
  if (normalizedQuote.length === 0) return false;
  if (normalizedNotes.includes(normalizedQuote)) return true;
  const quoteGraphemes = graphemes(normalizedQuote);
  if (quoteGraphemes.length < MIN_QUOTE_OVERLAP_GRAPHEMES) return false;
  for (let index = 0; index <= quoteGraphemes.length - MIN_QUOTE_OVERLAP_GRAPHEMES; index += 1) {
    const fragment = quoteGraphemes
      .slice(index, index + MIN_QUOTE_OVERLAP_GRAPHEMES)
      .join("");
    if (normalizedNotes.includes(fragment)) return true;
  }
  return false;
}

/** Validate the mechanical, run-bound facts in the private semantic attestation. */
export function validateThemeSummaryAssessments(
  input: ThemeSummaryValidationInput,
): ThemeSummaryValidationResult {
  const assessment = themeSummaryAssessmentFileSchema.parse(input.assessment);
  const books = mapEntries(input);
  const expected = new Map<string, { readonly bookKey: string; readonly theme: BookMap["themes"][number]; readonly bookMap: BookMap }>();
  for (const [bookKey, bookMap] of books) {
    for (const theme of bookMap.themes) {
      expected.set(entryKey(bookKey, theme.key), { bookKey, theme, bookMap });
    }
  }
  if (assessment.entries.length !== expected.size) {
    throw new Error(`theme summary assessment 覆盖数不匹配：期望 ${expected.size}，实际 ${assessment.entries.length}`);
  }
  const seen = new Set<string>();
  for (const entry of assessment.entries) {
    const key = entryKey(entry.bookKey, entry.themeKey);
    if (seen.has(key)) throw new Error(`theme summary assessment 重复：${entry.bookKey}/${entry.themeKey}`);
    seen.add(key);
    const target = expected.get(key);
    if (!target) throw new Error(`theme summary assessment 包含未受影响主题：${entry.bookKey}/${entry.themeKey}`);
    const summary = target.theme.summary;
    if (!summary) throw new Error(`Book Map theme 缺少 summary：${entry.bookKey}/${entry.themeKey}`);
    if (entry.summaryHash !== hashCanonical(summary)) {
      throw new Error(`theme summary assessment 的 summaryHash 不匹配：${entry.bookKey}/${entry.themeKey}`);
    }
    if (JSON.stringify(entry.sourceRefs) !== JSON.stringify(target.theme.sourceRefs)) {
      throw new Error(`theme summary assessment 的 sourceRefs 不匹配：${entry.bookKey}/${entry.themeKey}`);
    }
    if (!entry.notes.includes(entry.bookKey) && !entry.notes.includes(entry.themeKey)) {
      throw new Error(`theme summary assessment notes 缺少书籍或主题特异性：${entry.bookKey}/${entry.themeKey}`);
    }
    if (entry.notes.includes(summary)) {
      throw new Error(`theme summary assessment notes 不得复制完整 summary：${entry.bookKey}/${entry.themeKey}`);
    }
    for (const source of Object.values(target.bookMap.sources)) {
      if (containsPortableQuoteOverlap(entry.notes, source.quoteHint)) {
        throw new Error(`theme summary assessment notes 不得复制 source quotation：${entry.bookKey}/${entry.themeKey}`);
      }
    }
  }
  if (seen.size !== expected.size) throw new Error("theme summary assessment 未覆盖全部受影响主题");
  return { assessment, entries: assessment.entries };
}

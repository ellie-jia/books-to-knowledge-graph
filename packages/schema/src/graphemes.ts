const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** 自然句子边界；找不到时才退回严格的 grapheme 预算末尾。 */
const SENTENCE_ENDERS = new Set(["。", "！", "？", ".", "!", "?", "…"]);

const ELLIPSIS = "…";

export function countGraphemes(text: string): number {
  let count = 0;
  for (const _segment of segmenter.segment(text)) count += 1;
  return count;
}

function toClusters(text: string): string[] {
  return Array.from(segmenter.segment(text), (entry) => entry.segment);
}

/**
 * 按 grapheme 预算截断，优先在句子边界切分，并追加省略标记。
 * 返回值的 grapheme 数量保证不超过 maxGraphemes。见规格 §7.3 摘录预算。
 */
export function truncateToGraphemeBudget(text: string, maxGraphemes: number): string {
  if (!Number.isInteger(maxGraphemes) || maxGraphemes <= 0) {
    throw new RangeError("maxGraphemes 必须是正整数");
  }
  const clusters = toClusters(text);
  if (clusters.length <= maxGraphemes) return text;

  const budget = maxGraphemes - 1; // 为省略标记预留一个 grapheme
  if (budget === 0) return ELLIPSIS;

  let lastSentenceEnd = -1;
  for (let index = 0; index < budget; index += 1) {
    if (SENTENCE_ENDERS.has(clusters[index]!)) lastSentenceEnd = index;
  }

  const cut = lastSentenceEnd >= 0 ? lastSentenceEnd + 1 : budget;
  return clusters.slice(0, cut).join("").trimEnd() + ELLIPSIS;
}

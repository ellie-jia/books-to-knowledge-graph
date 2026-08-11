const SENTENCE_BOUNDARY = /[。！？.!?]+/u;
const HAS_CONTENT = /[\p{L}\p{N}]/u;

/** 句子计数：中文全角标点与 ASCII 标点视为同一类边界，纯标点片段不计数。 */
export function countSentences(value: string): number {
  return value
    .trim()
    .split(SENTENCE_BOUNDARY)
    .map((part) => part.trim())
    .filter((part) => HAS_CONTENT.test(part)).length;
}

/** 提取展示用的首句；与 countSentences 使用同一组中英文句界。 */
export function firstSentence(value: string): string {
  const trimmed = value.trim();
  const boundary = trimmed.search(/[。！？.!?]/u);
  if (boundary < 0) return trimmed;
  let end = boundary + 1;
  while (end < trimmed.length && /[。！？.!?]/u.test(trimmed[end]!)) end += 1;
  return trimmed.slice(0, end);
}

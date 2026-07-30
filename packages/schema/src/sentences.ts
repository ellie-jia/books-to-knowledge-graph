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

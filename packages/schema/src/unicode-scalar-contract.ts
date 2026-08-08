/** Counts Unicode scalar values, deliberately not grapheme clusters or UTF-16 units. */
export function countUnicodeScalarsV1(text: string): number {
  for (let index = 0; index < text.length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      // `charCodeAt` on an out-of-range index (a high surrogate at the very end of `text`)
      // returns NaN. Every NaN comparison is false, so a negated range check is required —
      // `next < 0xdc00 || next > 0xdfff` would silently evaluate to false for NaN and miss it.
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new TypeError("text contains a lone UTF-16 surrogate");
      }
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      throw new TypeError("text contains a lone UTF-16 surrogate");
    }
  }
  return Array.from(text).length;
}

export function utf8ByteLengthV1(text: string): number {
  countUnicodeScalarsV1(text);
  return new TextEncoder().encode(text).byteLength;
}

export const UNICODE_SCALAR_CONTRACT = "unicode-scalar-v1" as const;

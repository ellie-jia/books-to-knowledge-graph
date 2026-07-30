import {
  countGraphemes,
  type PortableExcerptPolicy,
  type PortableExcerptRegistry,
  type SourceSpan,
} from "@bkg/schema";

/**
 * 每书可携带引文预算必须在 D1 就阻断编译，不是记一笔留给 D3。D1 已经产出可携带的
 * `dist/data`；"只报告不阻断"意味着一份超预算的可发布产物已经躺在盘上了。
 * 见 copyright-and-source-boundaries.md、规格 §8.2。
 */
export function assertExcerptBudget(registry: PortableExcerptRegistry): void {
  for (const book of registry.books) {
    if (book.totalUniqueGraphemes > book.maxPortableGraphemes) {
      throw new Error(
        `${book.bookKey}：超出每书可携带引文预算（${book.totalUniqueGraphemes} / ${book.maxPortableGraphemes}）`,
      );
    }
  }
}

/**
 * 单条引文的硬上限。truncateToGraphemeBudget 现在保证这一点，但编译期仍要重新校验一次——
 * 不能信任截断器永远正确，超长引文一旦写进 dist 就是版权风险。
 */
export function assertQuoteLimits(
  sources: readonly SourceSpan[],
  policy: PortableExcerptPolicy,
): void {
  for (const span of sources) {
    const graphemeCount = countGraphemes(span.quote);
    if (graphemeCount > policy.sourceSpanQuoteMaxGraphemes) {
      throw new Error(
        `${span.key}：单条引文超过预算（${graphemeCount} / ${policy.sourceSpanQuoteMaxGraphemes}）`,
      );
    }
  }
}

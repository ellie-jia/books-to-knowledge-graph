import { z } from "zod";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { countGraphemes } from "./graphemes.js";
import { chapterKeySchema } from "./primitives.js";
import { sourceDisplaySchema } from "./source-display.js";

const SOURCE_SPAN_QUOTE_MAX = DEFAULT_PORTABLE_EXCERPT_POLICY.sourceSpanQuoteMaxGraphemes;

export const anchorIdSchema = z.string().regex(/^pa_[a-z0-9]+$/);

/** 运行时来源身份。Resolver 只接受这个形状。 */
export const sourceLocatorSchema = z
  .object({
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    anchorIds: z.array(anchorIdSchema).min(1),
  })
  .strict();

export const sourceSpanSchema = z
  .object({
    key: z.string().min(1),
    bookKey: z.string().min(1),
    chapterKey: chapterKeySchema,
    anchorIds: z.array(anchorIdSchema).min(1),
    quote: z.string().min(1),
    display: sourceDisplaySchema,
  })
  .strict()
  .refine((value) => countGraphemes(value.quote) <= SOURCE_SPAN_QUOTE_MAX, {
    message: `quote 不超过 ${SOURCE_SPAN_QUOTE_MAX} 个 grapheme；仅约束可携带 SourceSpan，local-sources 完整段落不受此限`,
    path: ["quote"],
  });

export type SourceLocator = z.infer<typeof sourceLocatorSchema>;
export type SourceSpan = z.infer<typeof sourceSpanSchema>;

/** 从完整 span 取出身份部分，丢弃 display。 */
export function toLocator(span: SourceSpan): SourceLocator {
  return {
    bookKey: span.bookKey,
    chapterKey: span.chapterKey,
    anchorIds: span.anchorIds,
  };
}

import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { scopedNodeRefSchema, scopedSourceRefSchema } from "./refs.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

export const CONNECTIONS_CONTRACT_VERSION = "2.0.0" as const;
/** Algorithm switch point, not a book-count limit. Above it, candidates come from retrieval. */
export const EXHAUSTIVE_THEME_PAIR_LIMIT = 200 as const;

/** New: themes have no pre-existing scoped ref schema, and two books may reuse a local theme key. */
export const scopedThemeRefSchema = z
  .object({ bookKey: semanticKeySchema, themeKey: semanticKeySchema })
  .strict();

/** New: a prior relation needs route scope, since equal connection keys may live in two routes. */
export const scopedPriorRefSchema = z
  .object({ routeKey: routeKeySchema, connectionKey: semanticKeySchema, connectionHash: sha256Schema })
  .strict();

export function scopedThemeKey(ref: { readonly bookKey: string; readonly themeKey: string }): string {
  return `${ref.bookKey}/${ref.themeKey}`;
}

export const derivedThemeDocumentSchema = z
  .object({
    themeRef: scopedThemeRefSchema,
    title: z.string().min(1),
    summary: z.string().min(1),
    itemRefs: z.array(scopedNodeRefSchema).min(1),
    sourceRefs: z.array(scopedSourceRefSchema).min(1),
    /** Deterministic concatenation used for lexical retrieval; never contains EPUB text. */
    searchText: z.string().min(1),
    documentHash: sha256Schema,
  })
  .strict();

export const themeDocumentCatalogSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    curationRequestHash: sha256Schema,
    collectionBookKeys: z.array(semanticKeySchema).min(1),
    documents: z.array(derivedThemeDocumentSchema),
    priorConnections: z.array(z.object({
      ref: scopedPriorRefSchema,
      connection: connectionSchema,
    }).strict()),
    priorAuthoritySnapshotHash: sha256Schema,
    catalogHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.documents.map((document) => scopedThemeKey(document.themeRef));
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "每个主题必须恰好物化一份文档，不得重复" });
    }
  });

export type DerivedThemeDocument = z.infer<typeof derivedThemeDocumentSchema>;
export type ThemeDocumentCatalog = z.infer<typeof themeDocumentCatalogSchema>;
export type ScopedThemeRef = z.infer<typeof scopedThemeRefSchema>;
export type ScopedPriorRef = z.infer<typeof scopedPriorRefSchema>;

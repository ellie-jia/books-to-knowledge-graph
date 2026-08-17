import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { MAX_CURATION_STAGE_INPUT_BYTES } from "./curation-transfer.js";
import { parseScopedRef, scopedNodeRefSchema, scopedSourceRefSchema } from "./refs.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { utf8ByteLengthV1 } from "./unicode-scalar-contract.js";

export const CONNECTIONS_CONTRACT_VERSION = "2.0.0" as const;
/** Algorithm switch point, not a book-count limit. Above it, candidates come from retrieval. */
export const EXHAUSTIVE_THEME_PAIR_LIMIT = 200 as const;
/** Agent supplements are bounded hints; Compiler-derived candidates remain authoritative. */
export const MAX_CONNECTION_AGENT_SUPPLEMENTS = 128 as const;
/** All connection-retrieval artifacts share the existing curation stage input budget. */
export const MAX_CONNECTION_RETRIEVAL_UTF8_BYTES = MAX_CURATION_STAGE_INPUT_BYTES;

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

const utf8BoundedTextSchema = z.string().min(1).refine(
  (value) => utf8ByteLengthV1(value) <= MAX_CONNECTION_RETRIEVAL_UTF8_BYTES,
  { message: `UTF-8 bytes must be <= ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES}` },
);

export const derivedThemeDocumentSchema = z
  .object({
    themeRef: scopedThemeRefSchema,
    title: z.string().min(1),
    summary: z.string().min(1),
    itemRefs: z.array(scopedNodeRefSchema).min(1),
    sourceRefs: z.array(scopedSourceRefSchema).min(1),
    /** Deterministic concatenation used for lexical retrieval; never contains EPUB text. */
    searchText: utf8BoundedTextSchema,
    documentHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const themeBook = value.themeRef.bookKey;
    for (const [field, refs] of [["itemRefs", value.itemRefs], ["sourceRefs", value.sourceRefs]] as const) {
      for (const [refIndex, ref] of refs.entries()) {
        if (parseScopedRef(ref).scope !== themeBook) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${field} 的 book scope 必须匹配 themeRef：${ref}`,
            path: [field, refIndex],
          });
        }
      }
    }
    const bytes = utf8ByteLengthV1(JSON.stringify(value));
    if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `derived theme document UTF-8 bytes exceed ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES}`,
      });
    }
  });

export const connectionCandidateOriginSchema = z.enum(["exhaustive", "retrieval", "agent_supplement"]);

export const connectionAgentSupplementPairSchema = z
  .object({
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    reason: z.string().trim().min(1).max(2_000),
  })
  .strict();

export const connectionAgentSupplementArtifactSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    requestHash: sha256Schema,
    supplements: z.array(connectionAgentSupplementPairSchema).max(MAX_CONNECTION_AGENT_SUPPLEMENTS),
  })
  .strict();

/** A candidate carries references only; the derived documents remain a single shared input. */
export const connectionCandidateSchema = z
  .object({
    candidateKey: semanticKeySchema,
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    origin: connectionCandidateOriginSchema,
    sharedTokens: z.array(z.string().min(1)).max(64),
    supplementReason: z.string().min(1).nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const [left, right] = value.themeRefs;
    if (left.bookKey === right.bookKey) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidate 必须连接不同书籍", path: ["themeRefs"] });
    }
    if (scopedThemeKey(left) >= scopedThemeKey(right)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "themeRefs 必须按 scoped ref code point 排序", path: ["themeRefs"] });
    }
    if (value.origin === "agent_supplement" && value.supplementReason === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Agent supplement candidate 必须带 reason", path: ["supplementReason"] });
    }
    if (value.origin !== "agent_supplement" && value.supplementReason !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "非 Agent supplement candidate 不得带 supplementReason", path: ["supplementReason"] });
    }
  });

export const connectionCandidateGenerationReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    algorithmVersion: z.literal("1.0.0"),
    mode: z.enum(["exhaustive", "retrieval"]),
    themeDocumentRefs: z.array(scopedThemeRefSchema),
    crossBookThemePairCount: z.number().int().nonnegative(),
    candidateCount: z.number().int().nonnegative(),
    encodedInputBytes: z.number().int().nonnegative(),
    totalInputBytes: z.number().int().nonnegative(),
    stageInputBudgetBytes: z.number().int().positive(),
    totalInputBudgetBytes: z.number().int().positive(),
    agentSupplementCount: z.number().int().nonnegative(),
    receiptHash: sha256Schema,
  })
  .strict();

export const connectionCandidateSetSchema = z
  .object({
    schemaVersion: z.literal(1),
    mode: z.enum(["exhaustive", "retrieval"]),
    documents: z.array(derivedThemeDocumentSchema),
    candidates: z.array(connectionCandidateSchema),
    receipt: connectionCandidateGenerationReceiptSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.receipt.mode !== value.mode) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidate mode 与 receipt.mode 不一致", path: ["receipt", "mode"] });
    }
    const documentRefs = value.documents.map((document) => scopedThemeKey(document.themeRef));
    if (new Set(documentRefs).size !== documentRefs.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "每个主题文档必须恰好出现一次", path: ["documents"] });
    }
    if (new Set(value.candidates.map((candidate) => candidate.candidateKey)).size !== value.candidates.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidateKey 不得重复", path: ["candidates"] });
    }
    const documentRefSet = new Set(documentRefs);
    for (const [index, candidate] of value.candidates.entries()) {
      for (const [refIndex, ref] of candidate.themeRefs.entries()) {
        if (!documentRefSet.has(scopedThemeKey(ref))) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidate 引用了不存在的主题文档", path: ["candidates", index, "themeRefs", refIndex] });
        }
      }
    }
    if (value.receipt.themeDocumentRefs.map(scopedThemeKey).join("|") !== documentRefs.join("|")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "receipt 必须列出完整且不重复的主题文档 refs", path: ["receipt", "themeDocumentRefs"] });
    }
    if (value.receipt.candidateCount !== value.candidates.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "receipt.candidateCount 与 candidates 不一致", path: ["receipt", "candidateCount"] });
    }
  });

export const priorConnectionSchema = z.object({
  ref: scopedPriorRefSchema,
  connection: connectionSchema,
}).strict();

export const priorConnectionsSchema = z.array(priorConnectionSchema).superRefine((value, ctx) => {
  const bytes = utf8ByteLengthV1(JSON.stringify(value));
  if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `prior connections UTF-8 bytes exceed ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES}`,
    });
  }
});

export const themeDocumentCatalogSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    curationRequestHash: sha256Schema,
    collectionBookKeys: z.array(semanticKeySchema).min(1),
    documents: z.array(derivedThemeDocumentSchema),
    priorConnections: priorConnectionsSchema,
    priorAuthoritySnapshotHash: sha256Schema,
    catalogHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.documents.map((document) => scopedThemeKey(document.themeRef));
    const collectionBooks = new Set(value.collectionBookKeys);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "每个主题必须恰好物化一份文档，不得重复" });
    }
    for (const [documentIndex, document] of value.documents.entries()) {
      const themeBook = document.themeRef.bookKey;
      if (!collectionBooks.has(themeBook)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `themeRef 的 bookKey 不属于当前 collection：${themeBook}`, path: ["documents", documentIndex, "themeRef", "bookKey"] });
      }
      for (const [field, refs] of [["itemRefs", document.itemRefs], ["sourceRefs", document.sourceRefs]] as const) {
        for (const [refIndex, ref] of refs.entries()) {
          const scope = parseScopedRef(ref).scope;
          if (!collectionBooks.has(scope) || scope !== themeBook) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} 的 book scope 必须匹配 themeRef：${ref}`, path: ["documents", documentIndex, field, refIndex] });
          }
        }
      }
    }
    for (const [connectionIndex, entry] of value.priorConnections.entries()) {
      for (const ref of [entry.connection.from, entry.connection.to, ...entry.connection.evidenceSourceRefs]) {
        const scope = parseScopedRef(ref).scope;
        if (!collectionBooks.has(scope)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `prior connection ref 不属于当前 collection：${ref}`, path: ["priorConnections", connectionIndex] });
        }
      }
    }
    const bytes = utf8ByteLengthV1(JSON.stringify(value));
    if (bytes > MAX_CONNECTION_RETRIEVAL_UTF8_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `theme document catalog UTF-8 bytes exceed ${MAX_CONNECTION_RETRIEVAL_UTF8_BYTES}`,
      });
    }
  });

export type DerivedThemeDocument = z.infer<typeof derivedThemeDocumentSchema>;
export type ThemeDocumentCatalog = z.infer<typeof themeDocumentCatalogSchema>;
export type ScopedThemeRef = z.infer<typeof scopedThemeRefSchema>;
export type ScopedPriorRef = z.infer<typeof scopedPriorRefSchema>;
export type ConnectionCandidate = z.infer<typeof connectionCandidateSchema>;
export type ConnectionCandidateGenerationReceipt = z.infer<typeof connectionCandidateGenerationReceiptSchema>;
export type ConnectionCandidateSet = z.infer<typeof connectionCandidateSetSchema>;

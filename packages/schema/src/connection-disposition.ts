import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { connectionAgentSupplementPairSchema, MAX_CONNECTION_AGENT_SUPPLEMENTS, scopedThemeRefSchema, scopedThemeKey } from "./connection-retrieval.js";
import { MAX_CURATION_STAGE_INPUT_BYTES } from "./curation-transfer.js";
import { type ScopedPriorRef } from "./connection-retrieval.js";
import { routeKeySchema } from "./runtime.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { utf8ByteLengthV1 } from "./unicode-scalar-contract.js";

export const CONNECTION_DISPOSITION_RECEIPT_SCHEMA_VERSION = 2 as const;
export const MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES = MAX_CURATION_STAGE_INPUT_BYTES;

/** Agent references history by stable route/key identity; Compiler supplies and checks its hash. */
export const connectionDispositionPriorRefSchema = z
  .object({ routeKey: routeKeySchema, connectionKey: semanticKeySchema })
  .strict();

export const connectionDispositionSchema = z
  .object({
    candidateKey: semanticKeySchema.nullable(),
    priorRef: connectionDispositionPriorRefSchema.nullable(),
    /** Agent supplement candidates are addressed by the scoped theme pair; Compiler derives their candidateKey. */
    supplementThemeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]).nullable().default(null),
    disposition: z.enum(["accepted", "rejected"]),
    proposedConnection: connectionSchema.nullable(),
    reason: z.string().trim().min(1),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ([value.candidateKey, value.priorRef, value.supplementThemeRefs].filter((entry) => entry !== null).length !== 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "disposition 必须恰好绑定一个 candidate、supplement theme pair 或 prior" });
    }
    if (value.supplementThemeRefs !== null) {
      const [left, right] = value.supplementThemeRefs;
      if (left.bookKey === right.bookKey || scopedThemeKey(left) >= scopedThemeKey(right)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "supplementThemeRefs 必须跨书且按 scoped ref 排序" });
      }
    }
    if (value.disposition === "accepted" && value.proposedConnection === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "accepted disposition 必须携带 proposedConnection" });
    }
    if (value.disposition === "rejected" && value.proposedConnection !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rejected disposition 不得携带 proposedConnection" });
    }
  });

/** The exact Agent-written payload. Hashes are deliberately not part of this schema. */
export const connectionDispositionArtifactSchema = z
  .object({
    schemaVersion: z.literal(CONNECTION_DISPOSITION_RECEIPT_SCHEMA_VERSION),
    mode: z.enum(["exhaustive", "retrieval"]),
    deterministicCandidateSetHash: sha256Schema,
    agentSupplementThemePairs: z.array(connectionAgentSupplementPairSchema).max(MAX_CONNECTION_AGENT_SUPPLEMENTS),
    dispositions: z.array(connectionDispositionSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.mode === "exhaustive" && value.agentSupplementThemePairs.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "exhaustive 模式已枚举全部跨书主题对，不接受 supplement" });
    }
  });

const acceptedRelationSchema = z
  .object({
    candidateKey: semanticKeySchema.nullable(),
    priorRef: connectionDispositionPriorRefSchema.nullable(),
    connection: connectionSchema,
    connectionHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.candidateKey === null) === (value.priorRef === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "accepted relation 必须恰好绑定一个 candidate 或 prior" });
    }
  });

/** Compiler-produced, canonical receipt. The Agent must never supply receiptHash or connectionHash. */
export const connectionDispositionReceiptSchema = z
  .object({
    schemaVersion: z.literal(CONNECTION_DISPOSITION_RECEIPT_SCHEMA_VERSION),
    mode: z.enum(["exhaustive", "retrieval"]),
    deterministicCandidateSetHash: sha256Schema,
    finalCandidateSetHash: sha256Schema,
    agentSupplementThemePairs: z.array(connectionAgentSupplementPairSchema).max(MAX_CONNECTION_AGENT_SUPPLEMENTS),
    priorAuthoritySnapshotHash: sha256Schema,
    dispositions: z.array(connectionDispositionSchema),
    acceptedRelations: z.array(acceptedRelationSchema),
    receiptHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.dispositions.map(dispositionKey);
    if (!keys.every((key, index) => index === 0 || key > keys[index - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "dispositions 必须按 subject key 排序且唯一", path: ["dispositions"] });
    }
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "dispositions 不得重复", path: ["dispositions"] });
    }
    const acceptedKeys = value.acceptedRelations.map(acceptedRelationKey);
    if (!acceptedKeys.every((key, index) => index === 0 || key > acceptedKeys[index - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "acceptedRelations 必须按 subject key 排序且唯一", path: ["acceptedRelations"] });
    }
    const bytes = utf8ByteLengthV1(JSON.stringify(value));
    if (bytes > MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `connection disposition receipt 超过 ${MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES} bytes` });
    }
  });

export type ConnectionDisposition = z.infer<typeof connectionDispositionSchema>;
export type ConnectionDispositionArtifact = z.infer<typeof connectionDispositionArtifactSchema>;
export type ConnectionDispositionReceipt = z.infer<typeof connectionDispositionReceiptSchema>;
export type AcceptedConnectionRelation = z.infer<typeof acceptedRelationSchema>;

/** Bound the raw Agent artifact before JSON.parse so malformed oversized input fails closed. */
export function parseBoundedConnectionDispositionArtifactJson(raw: string): unknown {
  const bytes = Buffer.byteLength(raw, "utf8");
  if (bytes > MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
    throw new Error(`connection disposition artifact exceeds ${MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES} UTF-8 bytes`);
  }
  return JSON.parse(raw) as unknown;
}

export function dispositionKey(value: Pick<ConnectionDisposition, "candidateKey" | "priorRef" | "supplementThemeRefs">): string {
  return value.candidateKey !== null
    ? `candidate:${value.candidateKey}`
    : value.priorRef !== null
      ? `prior:${value.priorRef.routeKey}/${value.priorRef.connectionKey}`
      : `supplement:${value.supplementThemeRefs!.map(scopedThemeKey).join("|")}`;
}

export function acceptedRelationKey(value: Pick<AcceptedConnectionRelation, "candidateKey" | "priorRef">): string {
  return value.candidateKey !== null
    ? `candidate:${value.candidateKey}`
    : `prior:${value.priorRef!.routeKey}/${value.priorRef!.connectionKey}`;
}

export function priorRefKey(ref: ScopedPriorRef): string {
  return `prior:${ref.routeKey}/${ref.connectionKey}`;
}

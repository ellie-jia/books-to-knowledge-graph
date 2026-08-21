import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { connectionDispositionPriorRefSchema } from "./connection-disposition.js";
import { MAX_CURATION_STAGE_INPUT_BYTES } from "./curation-transfer.js";
import {
  connectionAgentSupplementPairSchema,
  MAX_CONNECTION_AGENT_SUPPLEMENTS,
  priorConnectionsSchema,
  scopedThemeRefSchema,
} from "./connection-retrieval.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { runIdSchema, sortedUniqueArray } from "./workflow-run.js";

export const CONNECTION_CLOSURE_LOCK_FILENAME = "connection-closure.lock.json" as const;
export const MAX_CONNECTION_CLOSURE_LOCK_BYTES = MAX_CURATION_STAGE_INPUT_BYTES;

const durableConnectionDispositionSchema = z
  .object({
    candidateKey: semanticKeySchema.nullable(),
    priorRef: connectionDispositionPriorRefSchema.nullable(),
    supplementThemeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]).nullable(),
    disposition: z.enum(["accepted", "rejected"]),
    proposedConnection: connectionSchema.nullable(),
  })
  .strict();

export const connectionClosureLockSchema = z
  .object({
    schemaVersion: z.literal(1),
    routeKey: routeKeySchema,
    collectionBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
    bookMapSha256: z.record(semanticKeySchema, sha256Schema),
    connectionsSha256: sha256Schema,
    mode: z.enum(["exhaustive", "retrieval"]),
    deterministicCandidateSetHash: sha256Schema,
    finalCandidateSetHash: sha256Schema,
    agentSupplementThemePairs: z.array(connectionAgentSupplementPairSchema).max(MAX_CONNECTION_AGENT_SUPPLEMENTS),
    priorConnections: priorConnectionsSchema,
    candidateCount: z.number().int().safe().nonnegative(),
    dispositions: z.array(durableConnectionDispositionSchema),
    acceptedConnections: z.array(connectionSchema),
    sourceRunId: runIdSchema,
    lockHash: sha256Schema,
  })
  .strict();

export type DurableConnectionDisposition = z.infer<typeof durableConnectionDispositionSchema>;
export type ConnectionClosureLock = z.infer<typeof connectionClosureLockSchema>;

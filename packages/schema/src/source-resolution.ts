import { z } from "zod";
import { chapterKeySchema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";
import { collectionIdSchema } from "./runtime.js";

// This module deliberately keeps the resolver result independent from the local shard schema:
// the result is a bounded, agent-facing projection and never becomes a second source database.
const paragraphSchema = z.object({
  anchorId: anchorIdSchema,
  order: z.number().int().positive(),
  text: z.string().min(1),
  evidence: z.boolean(),
}).strict();

export const sourceResolutionReadySchema = z.object({
  schemaVersion: z.literal(1),
  status: z.literal("ready"),
  collectionId: collectionIdSchema,
  routeKey: z.string().min(1),
  sourceKey: z.string().min(1),
  bookKey: z.string().min(1),
  chapterKey: chapterKeySchema,
  chapterTitle: z.string().min(1),
  context: z.enum(["span", "chapter"]),
  paragraphs: z.array(paragraphSchema).min(1),
}).strict();

export const sourceResolutionUnavailableSchema = z.object({
  schemaVersion: z.literal(1),
  status: z.enum(["unavailable", "mismatch"]),
  collectionId: collectionIdSchema,
  sourceKey: z.string().min(1),
  reasonCode: z.enum(["local_sources_missing", "book_index_missing", "chapter_missing", "fingerprint_mismatch"]),
}).strict();

export const sourceResolutionResultSchema = z.discriminatedUnion("status", [
  sourceResolutionReadySchema,
  sourceResolutionUnavailableSchema,
]);

export type SourceResolutionReady = z.infer<typeof sourceResolutionReadySchema>;
export type SourceResolutionUnavailable = z.infer<typeof sourceResolutionUnavailableSchema>;
export type SourceResolutionResult = z.infer<typeof sourceResolutionResultSchema>;

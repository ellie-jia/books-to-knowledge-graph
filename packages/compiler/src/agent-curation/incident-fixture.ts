import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bookMapSchema, scopedNodeRefSchema, semanticKeySchema } from "@bkg/schema";
import { z } from "zod";

const FIXTURE_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "fixtures", "gate-hardening");

const shippedConnectionSchema = z.object({
  key: semanticKeySchema,
  from: scopedNodeRefSchema,
  to: scopedNodeRefSchema,
}).strict();

export const shippedOutcomeSchema = z.object({
  collectionBookKeys: z.array(semanticKeySchema).min(1),
  candidateCounts: z.record(z.string(), z.number().int().nonnegative()),
  negotiationCandidateCount: z.number().int().nonnegative(),
  acceptedConnections: z.array(shippedConnectionSchema),
}).strict();

export type ShippedOutcome = z.infer<typeof shippedOutcomeSchema>;

function readFixtureJson(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_ROOT, name), "utf8"));
}

export function loadShippedBookMap(): z.infer<typeof bookMapSchema> {
  return bookMapSchema.parse(readFixtureJson("shipped-negotiation-book-map.json"));
}

export function loadShippedOutcome(): ShippedOutcome {
  return shippedOutcomeSchema.parse(readFixtureJson("shipped-collection-outcome.json"));
}

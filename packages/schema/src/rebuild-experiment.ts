import { z } from "zod";
import { collectionBuildIdSchema } from "./collection-storage.js";

/**
 * TEMPORARY (plan: "2026-08-28-complete-book-knowledge-learning-synthesis.md", Task 9). Exists
 * only for the one-time rebuild-experiment migration of existing Collections onto Plan B. Delete
 * this file, its CLI wrapper, and the CLI registration once every existing Collection has accepted
 * or rejected its candidate — the ordinary `build`/`update` path never returns this shape.
 */

export const REBUILD_EXPERIMENT_NEXT_ACTION = "review_rebuild_experiment" as const;

/** Returned by `rebuild-experiment`: a candidate is sealed but `current.json` is untouched. */
export const rebuildExperimentPendingResultSchema = z
  .object({
    status: z.literal("needs_input"),
    nextAction: z.literal(REBUILD_EXPERIMENT_NEXT_ACTION),
    candidateBuildId: collectionBuildIdSchema,
  })
  .strict();

/** Returned by `rebuild-experiment accept`: the candidate is now the live build. */
export const rebuildExperimentAcceptedResultSchema = z
  .object({
    status: z.literal("completed"),
    nextAction: z.null(),
    buildId: collectionBuildIdSchema,
  })
  .strict();

export type RebuildExperimentPendingResult = z.infer<typeof rebuildExperimentPendingResultSchema>;
export type RebuildExperimentAcceptedResult = z.infer<typeof rebuildExperimentAcceptedResultSchema>;

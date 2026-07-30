import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { scopedEdgeRefSchema, scopedNodeRefSchema } from "./refs.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";

/** B 相对 A 的增量贡献类别。「都在谈判」不是增量，必须落在这六类之一。 */
export const incrementalContributionKindSchema = z.enum([
  "mechanism",
  "condition",
  "evidence",
  "action",
  "scale",
  "counterexample",
]);

/**
 * 判别联合：verified=true 时必须给出至少一个贡献类别与解释；verified=false 时只允许一个
 * 不通过原因，不得混入任何"成功态"字段——这样失败态无法悄悄携带一个从未被校验过的 kinds。
 */
export const incrementalContributionSchema = z.discriminatedUnion("verified", [
  z
    .object({
      verified: z.literal(true),
      kinds: z.array(incrementalContributionKindSchema).min(1),
      explanation: z.string().min(1),
    })
    .strict(),
  z
    .object({
      verified: z.literal(false),
      reason: z.string().min(1),
    })
    .strict(),
]);

export const gate1ConnectionAssessmentSchema = z
  .object({
    connectionKey: semanticKeySchema,
    relationTypeSupportedBySources: z.boolean(),
    endpointMeaningVerified: z
      .object({
        from: z.boolean(),
        to: z.boolean(),
      })
      .strict(),
    incrementalContribution: incrementalContributionSchema,
    explanationStatesIncrement: z.boolean(),
  })
  .strict();

export const gate1AssessmentSchema = z
  .object({
    schemaVersion: z.literal(1),
    gateProfile: z.literal("negotiation-demo-v1"),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    curationFingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    attempt: z.number().int().min(1).max(3),
    connections: z.array(gate1ConnectionAssessmentSchema).default([]),
    executablePath: z
      .object({
        title: z.string().min(1),
        goal: z.string().min(1),
        steps: z
          .array(
            z
              .object({
                nodeRef: scopedNodeRefSchema,
                action: z.string().min(1),
              })
              .strict(),
          )
          .min(2),
        transitions: z
          .array(
            z
              .object({
                from: scopedNodeRefSchema,
                to: scopedNodeRefSchema,
                edgeRef: scopedEdgeRefSchema,
                dependency: z
                  .object({
                    verified: z.boolean(),
                    rationale: z.string().min(1),
                  })
                  .strict(),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type Gate1Assessment = z.infer<typeof gate1AssessmentSchema>;
export type Gate1ConnectionAssessment = z.infer<typeof gate1ConnectionAssessmentSchema>;
export type IncrementalContribution = z.infer<typeof incrementalContributionSchema>;
export type IncrementalContributionKind = z.infer<typeof incrementalContributionKindSchema>;

import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { sortedUniqueArray } from "./workflow-run.js";

export const pairAssessmentSchema = z
  .object({
    bookKeys: z.tuple([semanticKeySchema, semanticKeySchema]),
    evaluatedNodeRefs: sortedUniqueArray(z.string().min(1), (ref) => ref, 1),
    evaluatedSourceRefs: sortedUniqueArray(z.string().min(1), (ref) => ref, 2),
    acceptedConnectionKeys: sortedUniqueArray(z.string().min(1), (key) => key),
    noConnectionReason: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.bookKeys[0] === value.bookKeys[1] || value.bookKeys[0]! >= value.bookKeys[1]!) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "bookKeys 必须是升序且来自两个不同书籍" });
    const hasReason = value.noConnectionReason !== undefined;
    if ((value.acceptedConnectionKeys.length > 0) === hasReason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "accepted connections 与 noConnectionReason 必须互斥" });
  });

export const pairAssessmentsSchema = z.object({ assessments: z.array(pairAssessmentSchema) }).strict();
export type PairAssessment = z.infer<typeof pairAssessmentSchema>;


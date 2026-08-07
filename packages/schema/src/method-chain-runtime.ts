import { z } from "zod";
import { methodChainRoleSchema } from "./presentation.js";
import { semanticKeySchema } from "./primitives.js";
import { viewGuideRuntimeSchema } from "./view-guide.js";

const runtimeStepSchema = z
  .object({
    nodeId: z.string().min(1),
    role: methodChainRoleSchema,
  })
  .strict();

const runtimeTransitionSchema = z
  .object({
    fromNodeId: z.string().min(1),
    toNodeId: z.string().min(1),
    edgeId: z.string().min(1),
  })
  .strict();

const runtimeBranchSchema = z
  .object({
    when: z.string().min(1),
    fromNodeId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    edgeIds: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((branch, ctx) => {
    if (branch.edgeIds.length !== Math.max(0, branch.nodeIds.length - 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "分支 edgeIds 必须与相邻 nodeIds 一一对应",
        path: ["edgeIds"],
      });
    }
  });

/** P0 阶段分组只有标题，始终展开；折叠状态属于 P1，见规格 §6.6.2。 */
const runtimePhaseSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const methodChainRuntimeSchema = z
  .object({
    schemaVersion: z.literal(2),
    type: z.literal("method-chain"),
    key: semanticKeySchema,
    title: z.string().min(1),
    goal: z.string().min(1),
    requiredForRelease: z.boolean(),
    entryNodeIds: z.array(z.string().min(1)).min(1),
    steps: z.array(runtimeStepSchema).min(1),
    transitions: z.array(runtimeTransitionSchema),
    branches: z.array(runtimeBranchSchema),
    phases: z.array(runtimePhaseSchema),
    guide: viewGuideRuntimeSchema,
  })
  .strict();

export type MethodChainRuntime = z.infer<typeof methodChainRuntimeSchema>;

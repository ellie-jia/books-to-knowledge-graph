import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import {
  scopedEdgeRefSchema,
  scopedGroupRefSchema,
  scopedNodeRefSchema,
} from "./refs.js";
import { viewGuideCurationSchema } from "./view-guide.js";

export const ungroupedPlacementSchema = z.enum([
  "context-periphery",
  "trailing-band",
  "side-column",
  "below-convergence",
]);

export const ungroupedSchema = z
  .object({
    placement: ungroupedPlacementSchema,
    title: z.string().min(1).optional(),
    overrides: z
      .array(
        z
          .object({
            match: z.literal("ai-synthesis"),
            placement: ungroupedPlacementSchema,
          })
          .strict(),
      )
      .max(1)
      .optional(),
  })
  .strict();

const customGroupSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    order: z.number().int().positive(),
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
  })
  .strict();

export const groupingSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("book-structure"),
      groupRefs: z.array(scopedGroupRefSchema).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("book-columns"),
      bookKeys: z.array(z.string().min(1)).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("custom"),
      groups: z.array(customGroupSchema).min(1),
      ungrouped: ungroupedSchema.optional(),
    })
    .strict(),
]);

export const canvasPresetKindSchema = z.enum([
  "full-graph",
  "common-question",
  "layered",
  "multi-perspective",
  "local-bridge",
]);

export const canvasLayoutSchema = z.enum(["containers", "columns", "vertical-bands", "radial"]);

export type UngroupedPlacement = z.infer<typeof ungroupedPlacementSchema>;
export type Ungrouped = z.infer<typeof ungroupedSchema>;
export type CustomGroup = z.infer<typeof customGroupSchema>;
export type Grouping = z.infer<typeof groupingSchema>;
export type CanvasPresetKind = z.infer<typeof canvasPresetKindSchema>;
export type CanvasLayout = z.infer<typeof canvasLayoutSchema>;

/** 需要 subject 与至少两个自定义分组的预设种类。 */
const SUBJECT_REQUIRED = new Set(["layered", "multi-perspective"]);

/**
 * 拆成"裸形状"与"校验函数"两个导出：`z.discriminatedUnion` 只接受 `ZodObject`
 * 成员，`.superRefine()` 的返回值是 `ZodEffects`，不能直接进四选一（view-curation.ts
 * 的 `views/*.yaml` 判别式需要复用这个形状）。`canvasSemanticPresetSchema` 保持原有的
 * 独立可用形态，供其余调用点继续单独 `.parse()`。
 */
export const canvasSemanticPresetObjectSchema = z
  .object({
    key: semanticKeySchema,
    kind: canvasPresetKindSchema,
    title: z.string().min(1),
    reason: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    subject: z.string().min(1).optional(),
    grouping: groupingSchema,
    layout: canvasLayoutSchema,
    focusNodeKeys: z.array(scopedNodeRefSchema).default([]),
    highlightEdgeKeys: z.array(scopedEdgeRefSchema).default([]),
    guide: viewGuideCurationSchema,
  })
  .strict();

export function refineCanvasSemanticPreset(
  preset: z.infer<typeof canvasSemanticPresetObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  if (SUBJECT_REQUIRED.has(preset.kind)) {
    if (!preset.subject) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${preset.kind} 预设必须声明 subject`,
        path: ["subject"],
      });
    }
    if (preset.grouping.type !== "custom" || preset.grouping.groups.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${preset.kind} 预设必须使用至少两个 custom 分组`,
        path: ["grouping"],
      });
    }
  }
  if (preset.grouping.type === "custom") {
    const seen = new Set<string>();
    for (const group of preset.grouping.groups) {
      if (seen.has(group.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `分组 key 重复：${group.key}`,
          path: ["grouping", "groups"],
        });
      }
      seen.add(group.key);
    }
  }
}

export const canvasSemanticPresetSchema = canvasSemanticPresetObjectSchema.superRefine(
  refineCanvasSemanticPreset,
);

export const methodChainRoleSchema = z.enum(["principle", "judgment", "method", "action"]);

const branchSchema = z
  .object({
    when: z.string().min(1),
    fromNodeKey: scopedNodeRefSchema,
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
    edgeKeys: z.array(scopedEdgeRefSchema).default([]),
  })
  .strict();

/** P0 阶段分组只有标题，始终展开；折叠状态属于 P1，见规格 §6.6.2。 */
const phaseSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
  })
  .strict();

/** 在有向图中检测环，返回 true 表示存在环。 */
function hasCycle(edges: ReadonlyArray<readonly [string, string]>): boolean {
  const outgoing = new Map<string, string[]>();
  for (const [from, to] of edges) {
    const list = outgoing.get(from) ?? [];
    list.push(to);
    outgoing.set(from, list);
  }
  const VISITING = 1;
  const DONE = 2;
  const state = new Map<string, number>();

  const walk = (node: string): boolean => {
    const current = state.get(node);
    if (current === VISITING) return true;
    if (current === DONE) return false;
    state.set(node, VISITING);
    for (const next of outgoing.get(node) ?? []) {
      if (walk(next)) return true;
    }
    state.set(node, DONE);
    return false;
  };

  for (const node of outgoing.keys()) {
    if (walk(node)) return true;
  }
  return false;
}

/** 拆分理由同 canvasSemanticPresetObjectSchema：discriminatedUnion 需要裸 ZodObject。 */
export const methodChainObjectSchema = z
  .object({
    type: z.literal("method-chain"),
    key: semanticKeySchema,
    title: z.string().min(1),
    goal: z.string().min(1),
    requiredForRelease: z.boolean(),
    entryNodeKeys: z.array(scopedNodeRefSchema).min(1),
    steps: z
      .array(z.object({ nodeKey: scopedNodeRefSchema, role: methodChainRoleSchema }).strict())
      .min(1),
    transitions: z
      .array(
        z
          .object({
            from: scopedNodeRefSchema,
            to: scopedNodeRefSchema,
            edgeKey: scopedEdgeRefSchema,
          })
          .strict(),
      )
      .default([]),
    branches: z.array(branchSchema).default([]),
    phases: z.array(phaseSchema).default([]),
    guide: viewGuideCurationSchema,
  })
  .strict();

export function refineMethodChain(
  chain: z.infer<typeof methodChainObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  const stepKeys = new Set(chain.steps.map((step) => step.nodeKey));
  const branchKeys = new Set(chain.branches.flatMap((branch) => branch.nodeKeys));
  const known = new Set([...stepKeys, ...branchKeys]);

  for (const entry of chain.entryNodeKeys) {
    if (!stepKeys.has(entry)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `入口节点不在 steps 中：${entry}`,
        path: ["entryNodeKeys"],
      });
    }
  }

  const edges: Array<[string, string]> = [];
  for (const transition of chain.transitions) {
    for (const endpoint of [transition.from, transition.to]) {
      if (!known.has(endpoint)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `转移端点不在 steps 或 branches 中：${endpoint}`,
          path: ["transitions"],
        });
      }
    }
    edges.push([transition.from, transition.to]);
  }

  for (const branch of chain.branches) {
    if (!known.has(branch.fromNodeKey)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `分支起点不在链路节点中：${branch.fromNodeKey}`,
        path: ["branches"],
      });
    }
    let previous = branch.fromNodeKey;
    for (const nodeKey of branch.nodeKeys) {
      edges.push([previous, nodeKey]);
      previous = nodeKey;
    }
  }

  if (hasCycle(edges)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "方法链的主链或分支存在循环依赖",
      path: ["transitions"],
    });
  }
}

export const methodChainSchema = methodChainObjectSchema.superRefine(refineMethodChain);

export type CanvasSemanticPreset = z.infer<typeof canvasSemanticPresetSchema>;
export type MethodChain = z.infer<typeof methodChainSchema>;
export type MethodChainRole = z.infer<typeof methodChainRoleSchema>;

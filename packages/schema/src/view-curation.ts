import { z } from "zod";
import {
  canvasSemanticPresetObjectSchema,
  methodChainObjectSchema,
  refineCanvasSemanticPreset,
  refineMethodChain,
} from "./presentation.js";
import { semanticKeySchema } from "./primitives.js";
import { scopedEdgeRefSchema, scopedNodeRefSchema } from "./refs.js";
import { viewGuideCurationSchema } from "./view-guide.js";

/** 决定四：full-graph 由 Compiler 合成，作者写 kind: full-graph 一律编译失败。 */
const canvasPresetFileSchema = canvasSemanticPresetObjectSchema.extend({
  type: z.literal("canvas-preset"),
});

const bridgeDefaultContextSchema = z
  .object({
    upstreamDepth: z.number().int().nonnegative(),
    downstreamDepth: z.number().int().nonnegative(),
    nodeKeys: z.array(scopedNodeRefSchema).min(1),
    edgeKeys: z.array(scopedEdgeRefSchema).default([]),
  })
  .strict();

/** 局部桥梁的轻量格式：一个文件描述一组桥梁，Compiler 各自规范化为一个 kind=local-bridge 预设。 */
const bridgeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    reason: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    coreEdgeKeys: z.array(scopedEdgeRefSchema).min(1),
    defaultContext: bridgeDefaultContextSchema,
    guide: viewGuideCurationSchema,
  })
  .strict();

const localBridgesFileSchema = z
  .object({
    type: z.literal("local-bridges"),
    title: z.string().min(1),
    bridges: z.array(bridgeSchema).min(1),
  })
  .strict();

const methodChainFileSchema = methodChainObjectSchema;

/** Task 10 在此基础上接入语义排序校验；D2 这里只需要形状能完成四选一的判别。 */
const overviewFileSchema = z
  .object({
    type: z.literal("overview"),
    recommendedConnectionKeys: z.array(semanticKeySchema).default([]),
  })
  .strict();

/**
 * `views/*.yaml` 的四选一判别式。§6.6.3/§6.6.4/§6.6.5/§6.6.2 各自的示例结构对应
 * canvas-preset / local-bridges / method-chain / overview 四个 type 取值。
 *
 * `z.discriminatedUnion` 只接受裸 `ZodObject` 成员，所以每个分支各自的跨字段校验
 * （`refineCanvasSemanticPreset`、`refineMethodChain`、局部桥梁的 key 去重）都挪到
 * 联合类型外层的 `superRefine` 里手动重放，而不是内嵌在每个分支里。
 */
export const viewCurationFileSchema = z
  .discriminatedUnion("type", [
    canvasPresetFileSchema,
    localBridgesFileSchema,
    methodChainFileSchema,
    overviewFileSchema,
  ])
  .superRefine((file, ctx) => {
    if (file.type === "canvas-preset") {
      refineCanvasSemanticPreset(file, ctx);
      if (file.kind === "full-graph") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "full-graph 由 Compiler 合成，不能在 views/*.yaml 中编写",
          path: ["kind"],
        });
      }
      if (file.priority === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "priority 0 保留给合成的 full-graph 预设",
          path: ["priority"],
        });
      }
    }
    if (file.type === "local-bridges") {
      const seen = new Set<string>();
      file.bridges.forEach((bridge, index) => {
        if (seen.has(bridge.key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `桥梁 key 重复：${bridge.key}`,
            path: ["bridges", index, "key"],
          });
        }
        seen.add(bridge.key);
        if (bridge.priority === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "priority 0 保留给合成的 full-graph 预设",
            path: ["bridges", index, "priority"],
          });
        }
      });
    }
    if (file.type === "method-chain") {
      refineMethodChain(file, ctx);
    }
  });

export type ViewCurationFile = z.infer<typeof viewCurationFileSchema>;
export type CanvasPresetFile = z.infer<typeof canvasPresetFileSchema>;
export type LocalBridgesFile = z.infer<typeof localBridgesFileSchema>;
export type BridgeEntry = z.infer<typeof bridgeSchema>;
export type OverviewFile = z.infer<typeof overviewFileSchema>;

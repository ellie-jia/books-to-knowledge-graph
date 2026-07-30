import { z } from "zod";
import { canvasPresetKindSchema } from "./presentation.js";
import { semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

const viewIndexEntrySchema = z
  .object({
    viewKey: semanticKeySchema,
    presetKey: semanticKeySchema.nullable(),
    type: z.enum(["canvas", "method-chain"]),
    kind: canvasPresetKindSchema.nullable(),
    title: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    quickAccess: z.boolean(),
  })
  .strict();

export const viewIndexSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    routeKey: routeKeySchema,
    entries: z.array(viewIndexEntrySchema).min(1),
  })
  .strict();

export type ViewIndex = z.infer<typeof viewIndexSchema>;

import { z } from "zod";
import { sha256Schema } from "./primitives.js";
import { workspaceRelativePathSchema } from "./workflow-run.js";

export const curationSelfCheckResultSchema = z
  .object({
    checkId: z.string().min(1),
    passed: z.boolean(),
    notes: z.string(),
  })
  .strict();

export const curationCompleteSubmissionSchema = z
  .object({
    requestHash: sha256Schema,
    executionMode: z.enum(["local", "remote"]),
    provider: z.string().min(1).nullable(),
    modifiedFiles: z.array(workspaceRelativePathSchema),
    selfCheckResults: z.array(curationSelfCheckResultSchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.executionMode === "local" && value.provider !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得声明 provider" });
    }
    if (value.executionMode === "remote" && value.provider === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "远程模式必须声明 provider" });
    }
    if (new Set(value.modifiedFiles).size !== value.modifiedFiles.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "modifiedFiles 不得重复" });
    }
    const checkIds = value.selfCheckResults.map((entry) => entry.checkId);
    if (new Set(checkIds).size !== checkIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "selfCheckResults.checkId 不得重复" });
    }
  });

export type CurationCompleteSubmission = z.infer<typeof curationCompleteSubmissionSchema>;

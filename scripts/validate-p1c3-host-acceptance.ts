import { readFile } from "node:fs/promises";
import { z } from "zod";

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

const eventSchema = z.object({
  kind: z.enum(["presentation", "agent_turn_ended", "approval", "decision_write", "semantic_write", "transfer", "curation", "skill_output"]),
  turnId: z.string().trim().min(1),
  path: z.string().trim().min(1).optional(),
}).strict();

const userTurnSchema = z.object({
  turnId: z.string().trim().min(1),
  role: z.literal("user"),
  events: z.array(eventSchema).min(1),
}).strict();

const presentationSchema = z.object({
  path: z.string().trim().min(1),
  hash: sha256Schema,
  candidateBooks: z.array(z.object({ bookKey: z.string().trim().min(1), title: z.string().trim().min(1) }).strict()).min(1),
  skillDestinationChoices: z.array(z.object({ root: z.string().trim().min(1), skillOutputPath: z.string().trim().min(1), recommended: z.boolean() }).strict()).min(1),
  selectedSkillOutputPath: z.string().trim().min(1),
  displayedFieldHashes: z.record(sha256Schema).refine((fields) => Object.keys(fields).length > 0),
}).strict().superRefine((value, ctx) => {
  if (!value.skillDestinationChoices.some((choice) => choice.recommended)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["skillDestinationChoices"], message: "缺少推荐 destination option" });
  }
  if (!value.skillDestinationChoices.some((choice) => choice.skillOutputPath === value.selectedSkillOutputPath)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["selectedSkillOutputPath"], message: "选中的 Skill path 不在 destination options 中" });
  }
});

const decisionSchema = z.object({
  path: z.string().trim().min(1),
  hash: sha256Schema,
  expectedHash: sha256Schema,
  presentationHash: sha256Schema,
  requestHash: sha256Schema,
  turnId: z.string().trim().min(1),
  selectedSkillOutputPath: z.string().trim().min(1),
}).strict();

const receiptSchema = z.object({
  schemaVersion: z.literal(1),
  guaranteeLevel: z.literal("workflow_order_only"),
  observation: z.enum(["two_user_turns_observed", "NOT_RUN"]),
  turns: z.array(userTurnSchema).max(2),
  presentation: presentationSchema,
  decision: decisionSchema,
  forbiddenBeforeApproval: z.array(z.string()),
}).strict();

export type HostAcceptanceReceipt = z.infer<typeof receiptSchema>;

const PRE_APPROVAL_FORBIDDEN_EVENTS = new Set(["decision_write", "semantic_write", "transfer", "curation", "skill_output"]);

export function validateP1C3HostAcceptance(input: unknown): HostAcceptanceReceipt {
  const receipt = receiptSchema.parse(input);
  const firstTurn = receipt.turns[0];
  if (firstTurn?.events.some((event) => event.kind === "approval")) {
    throw new Error("approval is forbidden in the first user turn");
  }
  if (receipt.observation === "NOT_RUN") return receipt;
  if (receipt.turns.length !== 2) throw new Error("two_user_turns_observed requires exactly two user turns");
  const first = receipt.turns[0]!;
  const second = receipt.turns[1]!;
  if (first.turnId === second.turnId || receipt.decision.turnId !== second.turnId) throw new Error("presentation and approval must be in different, ordered user turns");
  if (first.events.some((event) => event.turnId !== first.turnId) || second.events.some((event) => event.turnId !== second.turnId)) {
    throw new Error("event turnId must match its containing user turn");
  }
  if (first.events.some((event) => PRE_APPROVAL_FORBIDDEN_EVENTS.has(event.kind))) throw new Error("forbidden pre-approval artifact or semantic write observed");
  const presentationIndices = first.events.flatMap((event, index) => event.kind === "presentation" ? [index] : []);
  const endTurnIndices = first.events.flatMap((event, index) => event.kind === "agent_turn_ended" ? [index] : []);
  if (presentationIndices.length !== 1 || presentationIndices[0] !== 0) throw new Error("presentation must be the first event in the first user turn");
  if (endTurnIndices.length === 0) throw new Error("missing end-turn event after presentation");
  if (endTurnIndices.length !== 1 || endTurnIndices[0] !== 1 || endTurnIndices[0] !== first.events.length - 1) {
    throw new Error("agent turn must end immediately after presentation");
  }
  const approvalIndices = second.events.flatMap((event, index) => event.kind === "approval" ? [index] : []);
  if (approvalIndices.length !== 1 || approvalIndices[0] !== 0) throw new Error("approval must be the first event in the second user turn");
  if (receipt.forbiddenBeforeApproval.length > 0) throw new Error("forbiddenBeforeApproval is not empty");
  if (receipt.decision.hash !== receipt.decision.expectedHash) throw new Error("decision hash is stale");
  if (receipt.decision.presentationHash !== receipt.presentation.hash) throw new Error("decision is not bound to the displayed presentation hash");
  if (receipt.decision.selectedSkillOutputPath !== receipt.presentation.selectedSkillOutputPath) throw new Error("approval option is not the displayed Skill destination");
  return receipt;
}

if (process.argv[1]?.endsWith("validate-p1c3-host-acceptance.ts")) {
  const path = process.argv[2];
  if (!path) throw new Error("usage: validate-p1c3-host-acceptance.ts <receipt.json>");
  validateP1C3HostAcceptance(JSON.parse(await readFile(path, "utf8")));
}

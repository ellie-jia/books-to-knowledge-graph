import { z } from "zod";
import { CONNECTIONS_CONTRACT_VERSION } from "./connection-retrieval.js";
import { parseScopedRef, RESERVED_COLLECTION_SCOPE, scopedSourceRefSchema } from "./refs.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";

export const CONNECTION_RETRIEVAL_FIXTURE_SCHEMA_VERSION = 1 as const;
export const CONNECTION_RETRIEVAL_FIXTURE_VERSION = "1.0.1" as const;

export const connectionRetrievalFixtureBookKeySchema = semanticKeySchema.refine(
  (value) => value !== RESERVED_COLLECTION_SCOPE,
  { message: `bookKey 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}` },
);
export const connectionRetrievalFixtureEvidenceRefSchema = scopedSourceRefSchema.refine(
  (value) => parseScopedRef(value).scope !== RESERVED_COLLECTION_SCOPE,
  { message: `evidenceRef 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}` },
);

export const connectionRetrievalFixtureCaseKindSchema = z.enum([
  "positive_similar_wording",
  "positive_different_wording",
  "hard_negative",
]);

export const connectionRetrievalFixturePolicySchema = z
  .object({
    updateMode: z.literal("explicit_version_bump_and_human_review"),
    requiresExplicitVersionBump: z.literal(true),
    requiresHumanReview: z.literal(true),
    versionField: z.literal("fixtureVersion"),
    referenceUniqueness: z.enum(["global", "per_case"]),
    statement: z.string().min(1),
  })
  .strict();

const fixtureSideSchema = z
  .object({
    themeRef: z.object({ bookKey: connectionRetrievalFixtureBookKeySchema, themeKey: semanticKeySchema }).strict(),
    evidenceRef: connectionRetrievalFixtureEvidenceRefSchema,
  })
  .strict()
  .superRefine((side, ctx) => {
    if (parseScopedRef(side.evidenceRef).scope !== side.themeRef.bookKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "evidenceRef 的 book scope 必须匹配同侧 themeRef",
        path: ["evidenceRef"],
      });
    }
  });

export const connectionRetrievalFixtureCaseSchema = z
  .object({
    caseId: semanticKeySchema,
    kind: connectionRetrievalFixtureCaseKindSchema,
    expected: z.enum(["positive", "negative"]),
    left: fixtureSideSchema,
    right: fixtureSideSchema,
    humanRationale: z.string().trim().min(10),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.left.themeRef.bookKey === entry.right.themeRef.bookKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "黄金检索 case 必须连接不同书籍",
        path: ["right", "themeRef", "bookKey"],
      });
    }
    const positiveKind = entry.kind === "positive_similar_wording" || entry.kind === "positive_different_wording";
    if (positiveKind !== (entry.expected === "positive")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "positive case 必须 expected=positive，hard negative 必须 expected=negative",
        path: ["expected"],
      });
    }
  });

export const connectionRetrievalFixtureSchema = z
  .object({
    schemaVersion: z.literal(CONNECTION_RETRIEVAL_FIXTURE_SCHEMA_VERSION),
    fixtureId: semanticKeySchema,
    fixtureVersion: z.string().regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/u),
    contractVersion: z.literal(CONNECTIONS_CONTRACT_VERSION),
    policy: connectionRetrievalFixturePolicySchema,
    books: z.array(connectionRetrievalFixtureBookKeySchema).min(2),
    cases: z.array(connectionRetrievalFixtureCaseSchema).min(3),
    inputHash: sha256Schema,
    outputHash: sha256Schema,
    fixtureHash: sha256Schema,
  })
  .strict()
  .superRefine((fixture, ctx) => {
    if (new Set(fixture.books).size !== fixture.books.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "黄金检索 fixture 的 books 不得重复", path: ["books"] });
    }
    const books = new Set(fixture.books);
    const caseIds = new Set<string>();
    const kinds = new Set<string>();
    const themeRefs = new Map<string, { readonly caseIndex: number; readonly sideName: "left" | "right" }>();
    const evidenceRefs = new Map<string, { readonly caseIndex: number; readonly sideName: "left" | "right" }>();
    for (const [index, entry] of fixture.cases.entries()) {
      if (caseIds.has(entry.caseId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `黄金检索 case 重复：${entry.caseId}`, path: ["cases", index, "caseId"] });
      }
      caseIds.add(entry.caseId);
      kinds.add(entry.kind);
      for (const [sideName, side] of [["left", entry.left], ["right", entry.right]] as const) {
        if (!books.has(side.themeRef.bookKey)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${sideName} themeRef 使用了 fixture 外的书：${side.themeRef.bookKey}`, path: ["cases", index, sideName, "themeRef", "bookKey"] });
        }
        const themeRef = `${side.themeRef.bookKey}/${side.themeRef.themeKey}`;
        const previousTheme = themeRefs.get(themeRef);
        if (previousTheme && (fixture.policy.referenceUniqueness === "global" || previousTheme.caseIndex === index)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `黄金检索 themeRef 重复：${themeRef}`, path: ["cases", index, sideName, "themeRef"] });
        } else {
          themeRefs.set(themeRef, { caseIndex: index, sideName });
        }
        const previousEvidence = evidenceRefs.get(side.evidenceRef);
        if (previousEvidence && (fixture.policy.referenceUniqueness === "global" || previousEvidence.caseIndex === index)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `黄金检索 evidenceRef 重复：${side.evidenceRef}`, path: ["cases", index, sideName, "evidenceRef"] });
        } else {
          evidenceRefs.set(side.evidenceRef, { caseIndex: index, sideName });
        }
      }
    }
    for (const kind of connectionRetrievalFixtureCaseKindSchema.options) {
      if (!kinds.has(kind)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `黄金检索 fixture 缺少 case 类型：${kind}`, path: ["cases"] });
    }
    if (!fixture.policy.statement.toLocaleLowerCase().includes("version") || !fixture.policy.statement.toLocaleLowerCase().includes("review")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "policy.statement 必须明确版本升级与 review 要求", path: ["policy", "statement"] });
    }
  });

export type ConnectionRetrievalFixtureCase = z.infer<typeof connectionRetrievalFixtureCaseSchema>;
export type ConnectionRetrievalFixturePolicy = z.infer<typeof connectionRetrievalFixturePolicySchema>;
export type ConnectionRetrievalFixture = z.infer<typeof connectionRetrievalFixtureSchema>;

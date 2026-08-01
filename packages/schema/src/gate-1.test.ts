import { describe, expect, it } from "vitest";
import { gate1AssessmentSchema, gate1ConnectionAssessmentSchema } from "./gate-1.js";

const VALID_COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const VALID_ROUTE_KEY = "negotiation-strategy--a13f2c";
const VALID_FINGERPRINT = `sha256:${"a".repeat(64)}`;
const VALID_SEMANTIC_FINGERPRINT = `sha256:${"b".repeat(64)}`;

const validConnectionAssessment = {
  connectionKey: "suspend-supports-reframe",
  relationTypeSupportedBySources: true,
  endpointMeaningVerified: { from: true, to: true },
  incrementalContribution: {
    verified: true as const,
    kinds: ["mechanism" as const],
    explanation: "哈佛谈判课补充了识别对方决策权限的具体检查步骤。",
  },
  explanationStatesIncrement: true,
};

const validExecutablePath = {
  title: "诊断僵局并恢复推进",
  goal: "在陷入僵局时，先恢复对话推进，再确认双方问题表述一致。",
  steps: [
    { nodeRef: "advantage/suspend-core-dispute", action: "暂时搁置核心争议" },
    { nodeRef: "harvard/reframe-position-as-interest", action: "重新定义争议" },
  ],
  transitions: [
    {
      from: "advantage/suspend-core-dispute",
      to: "harvard/reframe-position-as-interest",
      edgeRef: "collection/suspend-supports-reframe",
      dependency: {
        verified: true,
        rationale: "只有先恢复推进，重新定义争议的讨论才有机会发生。",
      },
    },
  ],
};

const validAssessment = {
  schemaVersion: 1 as const,
  gateProfile: "negotiation-demo-v1" as const,
  collectionId: VALID_COLLECTION_ID,
  routeKey: VALID_ROUTE_KEY,
  curationFingerprint: VALID_FINGERPRINT,
  gate1SemanticFingerprint: VALID_SEMANTIC_FINGERPRINT,
  attempt: 1,
  connections: [validConnectionAssessment],
  executablePath: validExecutablePath,
};

describe("gate1ConnectionAssessmentSchema", () => {
  it("accepts a complete passing connection assessment", () => {
    expect(gate1ConnectionAssessmentSchema.safeParse(validConnectionAssessment).success).toBe(
      true,
    );
  });

  it("accepts a failed incremental contribution with a reason", () => {
    const ok = {
      ...validConnectionAssessment,
      incrementalContribution: { verified: false, reason: "两段来源都只在重复同一个论点。" },
    };
    expect(gate1ConnectionAssessmentSchema.safeParse(ok).success).toBe(true);
  });

  it("rejects verified:true with an empty contribution kind list", () => {
    const bad = {
      ...validConnectionAssessment,
      incrementalContribution: {
        verified: true,
        kinds: [],
        explanation: "没有实际类别却声称通过。",
      },
    };
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects verified:false without a reason", () => {
    const bad = {
      ...validConnectionAssessment,
      incrementalContribution: { verified: false },
    };
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects verified:false mixed with success-only fields", () => {
    const bad = {
      ...validConnectionAssessment,
      incrementalContribution: {
        verified: false,
        reason: "不通过",
        kinds: ["mechanism"],
      },
    };
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a missing semantic assertion field", () => {
    const bad = { ...validConnectionAssessment } as Record<string, unknown>;
    delete bad["relationTypeSupportedBySources"];
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an extra confidence-like field", () => {
    const bad = { ...validConnectionAssessment, confidence: 0.9 };
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an extra score field", () => {
    const bad = { ...validConnectionAssessment, score: 5 };
    expect(gate1ConnectionAssessmentSchema.safeParse(bad).success).toBe(false);
  });
});

describe("gate1AssessmentSchema", () => {
  it("accepts a complete valid assessment", () => {
    expect(gate1AssessmentSchema.safeParse(validAssessment).success).toBe(true);
  });

  it("accepts zero connection assessments as a development state", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, connections: [] }).success,
    ).toBe(true);
  });

  it("accepts one connection assessment as a development state", () => {
    expect(
      gate1AssessmentSchema.safeParse({
        ...validAssessment,
        connections: [validConnectionAssessment],
      }).success,
    ).toBe(true);
  });

  it("accepts two connection assessments as a development state", () => {
    expect(
      gate1AssessmentSchema.safeParse({
        ...validAssessment,
        connections: [
          validConnectionAssessment,
          { ...validConnectionAssessment, connectionKey: "another-connection" },
        ],
      }).success,
    ).toBe(true);
  });

  it("accepts executablePath: null as a development state", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, executablePath: null }).success,
    ).toBe(true);
  });

  it("rejects attempt 0", () => {
    expect(gate1AssessmentSchema.safeParse({ ...validAssessment, attempt: 0 }).success).toBe(
      false,
    );
  });

  it("rejects attempt 4", () => {
    expect(gate1AssessmentSchema.safeParse({ ...validAssessment, attempt: 4 }).success).toBe(
      false,
    );
  });

  it("rejects a missing gateProfile", () => {
    const bad = { ...validAssessment } as Record<string, unknown>;
    delete bad["gateProfile"];
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown gateProfile", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, gateProfile: "other-profile-v1" })
        .success,
    ).toBe(false);
  });

  it("rejects a missing curationFingerprint", () => {
    const bad = { ...validAssessment } as Record<string, unknown>;
    delete bad["curationFingerprint"];
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a malformed curationFingerprint", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, curationFingerprint: "sha256:abc" })
        .success,
    ).toBe(false);
  });

  it("rejects a missing gate1SemanticFingerprint", () => {
    const bad = { ...validAssessment } as Record<string, unknown>;
    delete bad["gate1SemanticFingerprint"];
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a malformed gate1SemanticFingerprint", () => {
    expect(
      gate1AssessmentSchema.safeParse({
        ...validAssessment,
        gate1SemanticFingerprint: "sha256:abc",
      }).success,
    ).toBe(false);
  });

  it("rejects an executable path with an unknown shape", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, executablePath: { title: "x" } })
        .success,
    ).toBe(false);
  });

  it("rejects an executable path that is not an object or null", () => {
    expect(
      gate1AssessmentSchema.safeParse({ ...validAssessment, executablePath: "not-an-object" })
        .success,
    ).toBe(false);
  });

  it("rejects an unscoped step node reference", () => {
    const bad = {
      ...validAssessment,
      executablePath: {
        ...validExecutablePath,
        steps: [
          { nodeRef: "suspend-core-dispute", action: "缺少 scope 前缀" },
          ...validExecutablePath.steps.slice(1),
        ],
      },
    };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unscoped transition edge reference", () => {
    const bad = {
      ...validAssessment,
      executablePath: {
        ...validExecutablePath,
        transitions: [
          { ...validExecutablePath.transitions[0]!, edgeRef: "suspend-supports-reframe" },
        ],
      },
    };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a transition missing edgeRef", () => {
    const bad = {
      ...validAssessment,
      executablePath: {
        ...validExecutablePath,
        transitions: [
          {
            from: validExecutablePath.transitions[0]!.from,
            to: validExecutablePath.transitions[0]!.to,
            dependency: validExecutablePath.transitions[0]!.dependency,
          },
        ],
      },
    };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a transition without an explicit dependency verification", () => {
    const bad = {
      ...validAssessment,
      executablePath: {
        ...validExecutablePath,
        transitions: [
          {
            ...validExecutablePath.transitions[0]!,
            dependency: { rationale: "缺少 verified 字段" },
          },
        ],
      },
    };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a transition without a rationale", () => {
    const bad = {
      ...validAssessment,
      executablePath: {
        ...validExecutablePath,
        transitions: [
          {
            ...validExecutablePath.transitions[0]!,
            dependency: { verified: true },
          },
        ],
      },
    };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an extra top-level score field", () => {
    const bad = { ...validAssessment, score: 0.95 };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an extra top-level approved field", () => {
    const bad = { ...validAssessment, approved: true };
    expect(gate1AssessmentSchema.safeParse(bad).success).toBe(false);
  });
});

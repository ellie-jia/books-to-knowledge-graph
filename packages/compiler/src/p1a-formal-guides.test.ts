import { dirname, resolve } from "node:path";
import { countViewGuideGraphemes, SKILL_TEMPLATE_VERSION } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { hashCanonical } from "./fingerprint.js";
import { COMPILER_PUBLICATION_VERSION } from "./emit-dist-data.js";
import { loadViews } from "./views/load-views.js";
import { createFilesystemReader } from "./authority/reader.js";

const ROUTE = "negotiation-strategy--a13f2c";
const FORMAL_GUIDE_HASHES = {
  "restart-stalled-negotiation": "sha256:3d5aeb99e6daad3b185ed8f1c72af5ec25e11fa2e0e523ff37cbc2a5af1cb2ae",
  "stalemate-process-bridge": "sha256:0d44aaa2ff5efeaae02538d96848adb59b7dd4b555bdc1aa8a2f150ac2ceb88c",
  "set-aside-audience-bridge": "sha256:5ef19995cc8fd0d7d1249fd10324ad1b73109f45e42a001191a96c4fd7c8b350",
  "information-icap-bridge": "sha256:ffb809af3aa1f3b23ddb3a988193d049e8e0c605947ff112bb3d9320a22e1823",
  "impasse-empathy-bridge": "sha256:4c2678f26dce7338083be32733a3b256813aba5d84a8f3a3df85ae5b3a95aca1",
  "sources-of-negotiation-power": "sha256:6eb31560ce27bda75d0b0ea5f903f1e9eb9d75eb760311dd8a3d06b20cfce0f4",
  "stalemate-to-audience": "sha256:1d3449836786bc58e9e43eea7db16f98453483b1c5f5f9b0d6c145150c2a9097",
} as const;

function viewsWorkspaceRoot(): string {
  const curationRoot = process.env.P1A_CURATION_ROOT;
  return curationRoot
    ? dirname(resolve(curationRoot))
    : resolve("archive/legacy-authority/2026-08-30");
}

describe("P1-A formal evidence-backed guides", () => {
  it("matches the exact seven-guide golden and remains comfortably within the publication budget", async () => {
    const root = viewsWorkspaceRoot();
    const views = await loadViews(root, ROUTE, { reader: createFilesystemReader(root) });
    const guides = [
      ...views.presets.map((view) => [view.key, view.guide] as const),
      ...views.methodChains.map((view) => [view.key, view.guide] as const),
    ];
    expect(views.presets).toHaveLength(6);
    expect(views.methodChains).toHaveLength(1);
    expect(views.presets.some((view) => view.key === "full-graph")).toBe(false);
    expect(guides).toHaveLength(7);
    expect(Object.fromEntries(guides.map(([key, guide]) => [key, hashCanonical(guide)]))).toEqual(
      FORMAL_GUIDE_HASHES,
    );
    for (const [, guide] of guides) {
      expect(guide).not.toBeNull();
      expect(countViewGuideGraphemes(guide!)).toBeLessThan(6_000);
      const sourceBooks = new Set([
        ...guide!.steps.flatMap((step) => step.sourceRefs),
        ...guide!.conditions.flatMap((statement) => statement.sourceRefs),
        ...guide!.limitations.flatMap((statement) => statement.sourceRefs),
      ].map((sourceRef) => sourceRef.split("/", 1)[0]));
      expect(sourceBooks).toEqual(new Set(["advantage", "harvard"]));
    }
    expect(COMPILER_PUBLICATION_VERSION).toBe("1.10.0");
    expect(SKILL_TEMPLATE_VERSION).toBe("skill-template-6");
  });

  it("keeps the MethodChain guide on the complete authored main chain exactly once", async () => {
    const root = viewsWorkspaceRoot();
    const views = await loadViews(root, ROUTE, { reader: createFilesystemReader(root) });
    const chain = views.methodChains.find((view) => view.key === "stalemate-to-audience");
    expect(chain).toBeDefined();
    expect(chain!.guide.steps.flatMap((step) => step.nodeKeys)).toEqual(
      chain!.steps.map((step) => step.nodeKey),
    );
    expect(chain!.guide.steps.map((step) => step.title)).toEqual([
      "诊断动力问题",
      "重设谈判流程",
      "让结果可被对内说明",
    ]);
  });
});

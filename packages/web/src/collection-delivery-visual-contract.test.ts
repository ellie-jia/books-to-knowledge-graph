// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

const visualSources = {
  directory: {
    path: "docs/design/explore-samples/o-collection-list-codex.html",
    sha256: "c2175116f145b2212907a0f4948a5dbeaf300638e8cd668e4dd54636f64c6df9",
  },
  skill: {
    path: "docs/design/explore-samples/n-skill-codex.html",
    sha256: "b929095f58e21aa1fd9833e937f0cdee8fc3fee5264501212575a5898042fc16",
  },
  sources: {
    path: "docs/design/explore-samples/m-sources-codex.html",
    sha256: "2620d572e67827af68f209c246badd26f10ad3a0fbc67712ef5c19972d7ead0e",
  },
  designSystem: {
    path: "docs/design/design-system.html",
    sha256: "82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492",
  },
} as const;

const landmarks = {
  directory: ["collection-tools", "tally", "list", "row"],
  skill: ["skill-usage", "caps", "mods", "technical-details"],
  sources: ["source-modes", "booktabs", "cov", "chapnav", "layout"],
} as const;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describe("Collection delivery visual contract", () => {
  it("pins every approved visual source to its exact hash", () => {
    for (const visualSource of Object.values(visualSources)) {
      expect(sha256(source(visualSource.path)), visualSource.path).toBe(visualSource.sha256);
    }
  });

  it("keeps the required structural landmarks in each delivery prototype", () => {
    for (const surface of Object.keys(landmarks) as Array<keyof typeof landmarks>) {
      const expectedLandmarks = landmarks[surface];
      const html = source(visualSources[surface].path);
      for (const landmark of expectedLandmarks) {
        expect(html, `${surface} landmark: ${landmark}`).toContain(landmark);
      }
    }
  });
});

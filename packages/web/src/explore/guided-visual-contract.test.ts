// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

function read(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describe("guided visual source contract", () => {
  const sources = {
    question: ["../../../../docs/design/explore-samples/h-question-solving-codex.html", "1a700e50d0ff073cac1b1a09dc41e71f24896e7e3e9e029fd6b7da3af0ebfbe0", ["readpair", "steps-block", "figure", "caveats"]],
    method: ["../../../../docs/design/explore-samples/k-method-chain-codex.html", "d209e6150db3ab1529dfe5dac4f1798acd7943b8186704997e7ce1750eba0847", ["goal", "shape", "path", "caveats"]],
    crossBook: ["../../../../docs/design/explore-samples/l-cross-book-bridge-codex.html", "29056aef072c22d86bf88df4a73bd0f9ec536e62b04f1de61919e16a9cba3ece", ["bridge-guide-title", "path", "contextsec", "caveats"]],
  } as const;

  it("keeps the approved prototype bytes", () => {
    for (const [name, [path, hash]] of Object.entries(sources)) {
      expect(sha256(read(path)), name).toBe(hash);
    }
    expect(root).toContain("books-to-knowledge-graph");
  });

  it("keeps the structural landmarks in every prototype", () => {
    for (const [name, [path, , landmarks]] of Object.entries(sources)) {
      const html = read(path);
      for (const landmark of landmarks) expect(html, `${name}: ${landmark}`).toContain(landmark);
    }
  });
});

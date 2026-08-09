import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateChapterCompletions } from "./chapter-analysis/finalize.js";

const roots = [
  process.env.P1B_CURATION_ROOT,
  process.env.P1B_ANALYSIS_ROOT,
  process.env.P1B_COMPILED_ROOT,
];
const enabled = roots.every((value) => Boolean(value));

describe.runIf(enabled)("formal chapter provenance preflight", () => {
  it("validates every request, completion, merge receipt and Digest before lock generation", async () => {
    const curationRoot = resolve(process.env.P1B_CURATION_ROOT!);
    const marker = "/.work/collections/";
    const markerIndex = curationRoot.indexOf(marker);
    expect(markerIndex).toBeGreaterThanOrEqual(0);
    const workspaceRoot = curationRoot.slice(0, markerIndex);
    const runId = curationRoot.slice(markerIndex + marker.length).split("/")[0]!;

    expect(resolve(process.env.P1B_ANALYSIS_ROOT!)).toContain(`/.work/collections/${runId}/`);
    expect(resolve(process.env.P1B_COMPILED_ROOT!)).toContain(`/.work/collections/${runId}/`);

    const result = await validateChapterCompletions(workspaceRoot, runId);
    expect(result.chapters).toHaveLength(87);
    expect(new Set(result.chapters.map((chapter) => `${chapter.bookKey}/${chapter.chapterKey}`)).size).toBe(87);
    expect(result.chapters.every((chapter) => chapter.completions.length > 0)).toBe(true);
  });
});

describe.runIf(!enabled)("formal chapter provenance preflight", () => {
  it("does not discover ignored runs when explicit roots are absent", () => {
    expect(roots.filter(Boolean)).toHaveLength(0);
  });
});

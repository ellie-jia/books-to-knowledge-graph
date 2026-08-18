import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("published Gate 5 contract", () => {
  it("selects the no-mock reasoning journey and prepares the artifact before serving", async () => {
    const config = await readFile("packages/web/playwright.published.config.ts", "utf8");
    const developmentConfig = await readFile("packages/web/playwright.config.ts", "utf8");
    expect(config).toContain('"published-shell.spec.ts"');
    expect(config).toContain('"explore-surfaces-published.spec.ts"');
    expect(config).toContain('"explore-visual-convergence-published.spec.ts"');
    expect(config).toContain('"gate-5-published-reasoning.spec.ts"');
    expect(config).toContain('"chapter-digests-published.spec.ts"');
    expect(config).toContain('"gate-7-generic-curation.spec.ts"');
    expect(config).toContain('"theme-summaries-published.spec.ts"');
    expect(config).toContain('"collection-skill-architecture-published.spec.ts"');
    expect(config).toContain('"grounded-skill-sources-published.spec.ts"');
    expect(config).toContain('"skill-evaluation-contract-published.spec.ts"');
    expect(config).toContain('"collection-delivery-surfaces-published.spec.ts"');
    expect(config).toContain('"collection-overview-published.spec.ts"');
    expect(config).toContain('"book-map-node-detail-published.spec.ts"');
    expect(config).toContain("npm run prepare:e2e:published && npm run serve:published");
    expect(config).toContain("reuseExistingServer: false");
    expect(developmentConfig).toContain('"gate-7-generic-curation.spec.ts"');
    expect(developmentConfig).toContain('"gate-9-trustworthy-journey.spec.ts"');
    expect(developmentConfig).toContain('"skill-evaluation-contract-published.spec.ts"');
    expect(developmentConfig).toContain('"explore-surfaces-published.spec.ts"');
    expect(developmentConfig).toContain('"guided-reading-surfaces-published.spec.ts"');
    expect(developmentConfig).toContain('"collection-delivery-surfaces-published.spec.ts"');
    expect(developmentConfig).toContain('"collection-overview-published.spec.ts"');
    expect(config).toContain('"guided-reading-surfaces-published.spec.ts"');
    expect(config).not.toContain('"guided-reading-layout.spec.ts"');
    for (const publishedSpec of [
      "published-shell.spec.ts",
      "explore-surfaces-published.spec.ts",
      "explore-visual-convergence-published.spec.ts",
      "gate-5-published-reasoning.spec.ts",
      "chapter-digests-published.spec.ts",
      "gate-7-generic-curation.spec.ts",
      "theme-summaries-published.spec.ts",
      "collection-skill-architecture-published.spec.ts",
      "grounded-skill-sources-published.spec.ts",
      "guided-reading-surfaces-published.spec.ts",
      "collection-delivery-surfaces-published.spec.ts",
      "collection-overview-published.spec.ts",
      "book-map-node-detail-published.spec.ts",
    ]) {
      expect(developmentConfig).toContain(`"${publishedSpec}"`);
    }
  });

  it("keeps the formal skill evaluation journey free of runtime interception", async () => {
    const spec = await readFile("packages/web/e2e/skill-evaluation-contract-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) expect(spec).not.toContain(forbidden);
    expect(spec).toContain("evals/collection-skill/suites/formal.json");
    expect(spec).toContain("caseRecord.evidenceExpectation");
    expect(spec).toContain("chapter.catalogPath");
    expect(spec).toContain("reference.webPath");
  });

  it("keeps the published guided journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/guided-reading-surfaces-published.spec.ts", "utf8");
    expect(spec).not.toMatch(/page\.route|route\.fulfill|registerE2RuntimeFixtures/);
  });

  it("keeps the grounded source journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/grounded-skill-sources-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) expect(spec).not.toContain(forbidden);
  });

  it("keeps the formal reasoning journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/gate-5-published-reasoning.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) {
      expect(spec).not.toContain(forbidden);
    }
  });

  it("keeps the published visual journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/explore-visual-convergence-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) {
      expect(spec).not.toContain(forbidden);
    }
  });

  it("keeps the formal chapter journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/chapter-digests-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) {
      expect(spec).not.toContain(forbidden);
    }
  });

  it("keeps the generic Gate 7 journey free of runtime interception and fixture injection", async () => {
    const spec = await readFile("packages/web/e2e/gate-7-generic-curation.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) expect(spec).not.toContain(forbidden);
  });

  it("keeps the editorial overview published journey free of runtime, Skill, and source interception", async () => {
    const spec = await readFile("packages/web/e2e/collection-overview-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures", "/skills/", "/local-sources/"]) {
      expect(spec).not.toContain(forbidden);
    }
  });

  it("keeps the theme-summary journey free of runtime interception and fixture injection", async () => {
    const config = await readFile("packages/web/playwright.published.config.ts", "utf8");
    expect(config).toContain('"theme-summaries-published.spec.ts"');
    const spec = await readFile("packages/web/e2e/theme-summaries-published.spec.ts", "utf8");
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) expect(spec).not.toContain(forbidden);
  });

  it("keeps the collection delivery journey no-mock and published", async () => {
    const config = await readFile("packages/web/playwright.published.config.ts", "utf8");
    const developmentConfig = await readFile("packages/web/playwright.config.ts", "utf8");
    const spec = await readFile("packages/web/e2e/collection-delivery-surfaces-published.spec.ts", "utf8");
    expect(config).toContain('"collection-delivery-surfaces-published.spec.ts"');
    expect(developmentConfig).toContain('"collection-delivery-surfaces-published.spec.ts"');
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures"]) expect(spec).not.toContain(forbidden);
    const prepare = config.indexOf("npm run prepare:e2e:published && npm run serve:published");
    expect(prepare).toBeGreaterThanOrEqual(0);
    expect(config.indexOf("prepare:e2e:published")).toBeLessThan(config.indexOf("serve:published"));
  });

  it("keeps the published Book Map journey free of runtime and network interception", async () => {
    const config = await readFile("packages/web/playwright.published.config.ts", "utf8");
    const developmentConfig = await readFile("packages/web/playwright.config.ts", "utf8");
    const spec = await readFile("packages/web/e2e/book-map-node-detail-published.spec.ts", "utf8");
    expect(config).toContain('"book-map-node-detail-published.spec.ts"');
    expect(developmentConfig).toContain('"book-map-node-detail-published.spec.ts"');
    for (const forbidden of ["page.route(", "route.fulfill(", "runtime-fixtures", "/data/", "/skills/", "/local-sources/"]) {
      expect(spec).not.toContain(forbidden);
    }
  });
});

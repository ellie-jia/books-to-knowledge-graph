import { expect, test } from "@playwright/test";

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const INDEX_PATH = `/collections/${ROUTE_KEY}/explore`;
const GRAPH_PATH = `/collections/${ROUTE_KEY}/graph`;

type PublishedViewEntry = {
  readonly kind: string | null;
  readonly presetKey: string | null;
  readonly priority: number;
  readonly title: string;
};

type PublishedViewIndex = {
  readonly entries: readonly PublishedViewEntry[];
};

async function loadViewIndex(page: import("@playwright/test").Page): Promise<PublishedViewIndex> {
  const response = await page.request.get(`/data/collections/${ROUTE_KEY}/views/index.json`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as PublishedViewIndex;
}

function authoredQuestion(index: PublishedViewIndex): PublishedViewEntry {
  const entry = [...index.entries]
    .filter((candidate) => candidate.kind === "common-question" && candidate.presetKey !== null)
    .sort((left, right) => left.priority - right.priority || left.presetKey!.localeCompare(right.presetKey!))[0];
  expect(entry, "published ViewIndex must contain a common-question entry").toBeDefined();
  return entry!;
}

test.describe("Explore discovery surfaces — published", () => {
test("published multi-perspective views stay in the question-exploration category", async ({ page }) => {
  const index = await loadViewIndex(page);
  const multiPerspective = index.entries.find((entry) => entry.kind === "multi-perspective" && entry.title === "谈判力量来自哪里？");
  expect(multiPerspective, "published ViewIndex must contain the formal multi-perspective question").toBeDefined();

  await page.goto(INDEX_PATH);
  await page.locator(".explore-index-search input").fill(multiPerspective!.title);
  const questionSection = page.locator(".explore-index-category--question");
  await expect(questionSection.getByRole("link", { name: new RegExp(multiPerspective!.title) })).toHaveCount(1);
  await expect(page.locator(".explore-index-category--cross-book")).toHaveCount(0);
});

test("published Explore index filters, opens a real topic, and restores mode/query history", async ({ page }) => {
  await page.goto(INDEX_PATH);
  await expect(page.getByTestId("page-explore-index")).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);

  const search = page.locator(".explore-index-search input");
  await search.fill("停滞");
  await expect(page.locator(".explore-topic-row").filter({ hasText: "如何让停滞的谈判重新推进？" })).toHaveCount(1);

  const advantage = page.getByRole("checkbox", { name: "优势谈判" });
  const harvard = page.getByRole("checkbox", { name: "哈佛商学院谈判课" });
  await page.locator("label.explore-index-chip--book").filter({ hasText: "优势谈判" }).click();
  await page.locator("label.explore-index-chip--book").filter({ hasText: "哈佛商学院谈判课" }).click();
  await expect(advantage).toBeChecked();
  await expect(harvard).toBeChecked();
  await expect(page).toHaveURL(/book=advantage.*book=harvard|book=harvard.*book=advantage/);
  await expect(page.locator(".explore-topic-row").filter({ hasText: "如何让停滞的谈判重新推进？" })).toHaveCount(1);

  const filteredIndexUrl = page.url();
  await page.getByRole("link", { name: /知识全景|Knowledge panorama/ }).click();
  await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);

  await page.goBack();
  await expect(page.getByTestId("page-explore-index")).toBeVisible();
  await expect(search).toHaveValue("停滞");
  await expect(advantage).toBeChecked();
  await expect(harvard).toBeChecked();
  await expect(page).toHaveURL(filteredIndexUrl);

  await page.goForward();
  await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
});

test("published panorama opens authored theme, relation, source, and topic-view details", async ({ page }) => {
  const index = await loadViewIndex(page);
  const question = authoredQuestion(index);

  await page.goto(INDEX_PATH);
  await page.locator(".explore-topic-row").filter({ hasText: question.title }).first().click();
  await expect(page).toHaveURL(new RegExp(`/explore/knowledge-canvas\\?preset=${question.presetKey}`));
  await expect(page.getByTestId("knowledge-canvas")).toBeVisible();

  await page.goto(GRAPH_PATH);
  await expect(page).toHaveURL(new RegExp(`/explore/knowledge-canvas\\?preset=full-graph`));
  await expect(page.getByTestId("knowledge-panorama")).toBeVisible();

  const stalemateTheme = page.locator(".panorama-theme-selector").filter({ hasText: "僵局处理与让步设计" }).first();
  const processTheme = page.locator(".panorama-theme-selector").filter({ hasText: "流程之力：改变互动" }).first();
  await expect(stalemateTheme).toBeVisible();
  await expect(processTheme).toBeVisible();

  await stalemateTheme.click();
  await expect(page.getByTestId("panorama-theme-details")).toContainText("僵局处理与让步设计");

  const relationCell = page.getByRole("button", { name: /僵局处理与让步设计.*流程之力：改变互动|流程之力：改变互动.*僵局处理与让步设计/ });
  await expect(relationCell).toBeVisible();
  await relationCell.click();
  await expect(page.getByTestId("panorama-relation-details")).toContainText("制宪会议案例");
  await page.goto(GRAPH_PATH);
  await page.locator(".panorama-theme-selector").filter({ hasText: "僵局处理与让步设计" }).first().click();
  await page.getByRole("button", { name: "困境与动力重建" }).click();
  await expect(page.getByTestId("panorama-inspector")).toContainText("困境与动力重建");
  await expect(page.getByRole("link", { name: /在来源页打开这一段|Open this passage/ }).first()).toBeVisible();
  await expect(page.getByTestId("node-details-view-references").getByRole("link", { name: "如何让停滞的谈判重新推进？" })).toBeVisible();
});
});

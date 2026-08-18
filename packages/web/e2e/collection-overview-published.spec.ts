import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";
const NEGOTIATION_THEME_SUMMARIES = [
  "本主题把目标设定、底线、信息需求与替代方案组织成谈判前的准备框架。它帮助谈判者先明确要争取什么、能让到哪里以及还需验证什么，再据此选择策略，避免只靠临场反应。",
  "本主题用架构、流程与同理心三种力量诊断谈判为何受阻。先确认障碍来自选择如何被定义、互动如何运行，还是各方未能理解彼此，再选择干预，可以避免在错误层面反复争论方案。",
];
const NEGOTIATION_RELATION_KEYS = [
  "contract-drafting-vs-process-control",
  "culture-validation-vs-empathy",
  "focus-problem-vs-separate-people",
  "impasse-third-party-vs-empathy",
  "information-gathering-to-icap",
  "mediation-choice-vs-process-reset",
  "opening-anchor-vs-early-framing",
  "power-inventory-vs-three-forces",
  "set-aside-and-audience-framing",
  "stalemate-momentum-and-process-control",
  "time-pressure-vs-next-step",
  "wording-signals-vs-strategic-ambiguity",
];

async function chooseChineseInterface(page: import("@playwright/test").Page): Promise<void> {
  const switcher = page.getByRole("group", { name: /界面语言|Interface language/i });
  await switcher.getByRole("button", { name: "简体中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
}

test("published formal negotiation overview keeps authored content and authority order", async ({ page }) => {
  const response = await page.goto(`/collections/${ROUTE}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);

  await expect(page.getByRole("heading", { level: 1, name: "谈判策略" })).toBeVisible();
  await expect(page.getByTestId("collection-description")).toContainText("比较两本谈判经典在策略节奏、利益分析、信息获取与决策结构上的互补方法。");
  await expect(page.getByTestId("overview-book-sheet")).toHaveCount(2);
  await expect(page.getByTestId("overview-book-sheet").first()).toContainText("优势谈判");
  await expect(page.getByTestId("overview-book-sheet").nth(1)).toContainText("哈佛商学院谈判课");

  const bookSheets = page.getByTestId("overview-book-sheet");
  for (const [index, summary] of NEGOTIATION_THEME_SUMMARIES.entries()) {
    await bookSheets.nth(index).getByRole("button", { name: /展开主题摘要/ }).first().click();
    await expect(bookSheets.nth(index).getByText(summary, { exact: true })).toBeVisible();
  }

  await expect(page.getByTestId("overview-connection-row")).toHaveCount(4);
  await page.getByRole("button", { name: /展开其余 8 条/ }).click();
  await expect(page.getByTestId("overview-connection-row")).toHaveCount(12);
  expect(await page.getByTestId("overview-connection-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-connection-key")))).toEqual(NEGOTIATION_RELATION_KEYS);
});

test("published authored relationship opens its available guided view", async ({ page }) => {
  await page.goto(`/collections/${ROUTE}`);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);

  await page.getByRole("button", { name: /展开其余 8 条/ }).click();
  const relationship = page.getByTestId("overview-connection-row").filter({ hasText: "困境破局的具体抓手" });
  await expect(relationship).toBeVisible();
  const guidedView = relationship.getByRole("link");
  await expect(guidedView).toHaveAttribute(
    "href",
    `/collections/${ROUTE}/explore/knowledge-canvas?preset=stalemate-process-bridge`,
  );
  await guidedView.click();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/explore/knowledge-canvas\\?preset=stalemate-process-bridge$`));
  await expect(page.locator("article.guided-reading--cross-book")).toBeVisible();
  await expect(page.locator(".guided-path")).toBeVisible();
});

test("published workspace keeps the removed connections route as a 404 page without a catalog nav item", async ({ page }) => {
  await page.goto(`/collections/${ROUTE}/connections`);
  await expect(page.locator(".appbar")).toBeVisible();
  await expect(page.locator(".collection-workspace-nav")).toBeVisible();
  await expect(page.getByText(/找不到这个页面|We couldn't find this page/)).toBeVisible();
  await expect(page.getByTestId("page-overview")).toHaveCount(0);
  await expect(page.locator('.collection-workspace-nav a[href*="/connections"]')).toHaveCount(0);
});

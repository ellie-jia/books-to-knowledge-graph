import { expect, test } from "@playwright/test";
import axe from "axe-core";

const NEGOTIATION_ROUTE = "negotiation-strategy--a13f2c";
const REGENERATIVE_ROUTE = "regenerative-growing--477e79";
const NEGOTIATION_SUMMARIES = [
  "本主题把目标设定、底线、信息需求与替代方案组织成谈判前的准备框架。它帮助谈判者先明确要争取什么、能让到哪里以及还需验证什么，再据此选择策略，避免只靠临场反应。",
  "本主题用架构、流程与同理心三种力量诊断谈判为何受阻。先确认障碍来自选择如何被定义、互动如何运行，还是各方未能理解彼此，再选择干预，可以避免在错误层面反复争论方案。",
];
const REGENERATIVE_SUMMARIES = [
  "本主题把土壤孔隙、水气状态、有机质分解、根系活动与微生物协作视为相互影响的生态过程。实践重点是先观察这些反馈，再以低扰动方式调整水分与养分管理，使资源循环和土壤恢复能力逐步改善。",
  "本主题把光照、根域、容器重量、排水、轮作混植与收获记录组织成阳台种植的反馈循环。种植者根据实际生长和资源压力持续调整位置、浇水与组合，而不是把一次性的品种或操作建议当成固定答案。",
];

async function chooseChineseInterface(page: import("@playwright/test").Page): Promise<void> {
  const switcher = page.getByRole("group", { name: /界面语言|Interface language/i });
  await switcher.getByRole("button", { name: "简体中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
}

async function expandAllVisibleSummaries(page: import("@playwright/test").Page): Promise<void> {
  const buttons = page.getByRole("button", { name: "查看完整主题说明" });
  while (await buttons.count() > 0) await buttons.first().click();
}

test("published overviews expose bounded previews and exact formal summaries", async ({ page }) => {
  await page.goto(`/collections/${NEGOTIATION_ROUTE}`);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);
  await expect(page.locator(".theme-coverage-description")).toHaveText(
    "主题将书中讨论同一问题的知识点归在一起，帮助你快速了解这组书覆盖了哪些问题与方法。",
  );
  await expect(page.locator(".theme-coverage-row")).toHaveCount(6);
  await expect(page.getByText("在知识全景中查看全部 15 个主题")).toHaveAttribute(
    "href",
    `/collections/${NEGOTIATION_ROUTE}/explore/knowledge-canvas?preset=full-graph`,
  );
  await expect(page.locator(".theme-coverage-entry")).toHaveCount(6);
  await expect(page.locator(".theme-coverage-book--book-1").first()).toBeVisible();
  await expect(page.locator(".theme-coverage-book--book-2").first()).toBeVisible();
  await expandAllVisibleSummaries(page);
  for (const summary of NEGOTIATION_SUMMARIES) await expect(page.getByText(summary)).toBeVisible();
});

test("published regenerative overview keeps same-title book explanations distinct", async ({ page }) => {
  await page.goto(`/collections/${REGENERATIVE_ROUTE}`);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);
  await expect(page.locator(".theme-coverage-row")).toHaveCount(1);
  await expect(page.locator(".theme-coverage-entry")).toHaveCount(2);
  await expandAllVisibleSummaries(page);
  for (const summary of REGENERATIVE_SUMMARIES) await expect(page.getByText(summary)).toBeVisible();
});

test("published single-book map and Skill preserve the same formal theme summary", async ({ page }) => {
  await page.goto(`/collections/${NEGOTIATION_ROUTE}/books/advantage`);
  await expect(page.getByTestId("page-book")).toBeVisible();
  await expect(page.locator(".theme-node-summary").first()).toHaveText(NEGOTIATION_SUMMARIES[0]!);

  await page.goto(`/collections/${NEGOTIATION_ROUTE}/skill?file=books%2Fadvantage.md`);
  await expect(page.getByTestId("page-skill")).toBeVisible();
  await expect(page.locator(".skill-browser-content")).toContainText("谈判目标与准备框架");
  await expect(page.locator(".skill-browser-content")).toContainText(NEGOTIATION_SUMMARIES[0]!);
});

test("published theme summaries remain accessible and fit a 390px viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/collections/${REGENERATIVE_ROUTE}`);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.getByRole("button", { name: "查看完整主题说明" }).first().focus();
  await expect(page.locator(":focus")).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => {
    const runner = (globalThis as typeof globalThis & { axe: { run(): Promise<{ violations: Array<{ impact: string | null }> }> } }).axe;
    return (await runner.run()).violations.filter((violation) => violation.impact === "critical" || violation.impact === "serious");
  });
  expect(violations).toEqual([]);
});

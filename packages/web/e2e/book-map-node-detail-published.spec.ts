import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";
const BOOK = "advantage";
const THEME = "impasse-and-concessions";
const THEME_TITLE = "僵局处理与让步设计";
const THEME_SUMMARY = "本主题区分僵局、困境与死胡同等不同停滞状态，并汇集搁置议题、重建动力、条件交换和第三方介入等处理方法。使用时应先判断停滞类型，再选择恢复推进的手段，而不是把所有卡住都当成同一种问题。";
const CHAPTER = "ch12";
const CHAPTER_TITLE = "第11节 遇到困境时怎么办";
const NODE = "困境与动力重建";
const NODE_SOURCE_TEXT = "你有时会陷入困境，它介于僵局和死胡同之间";
const CROSS_BOOK_RELATION = "e_0e54d2";
const AUTHORED_VIEW_PRESET = "stalemate-process-bridge";

async function chooseChineseInterface(page: import("@playwright/test").Page): Promise<void> {
  const switcher = page.getByRole("group", { name: /界面语言|Interface language/i });
  await switcher.getByRole("button", { name: "简体中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
}

test("published formal collection opens a source-backed Book Map and node detail rail", async ({ page }) => {
  const response = await page.goto(`/collections/${ROUTE}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await chooseChineseInterface(page);

  const advantageSheet = page.locator(`.overview-book-sheet[data-book-key="${BOOK}"]`);
  await expect(advantageSheet).toContainText("优势谈判");
  await advantageSheet.locator(".overview-book-map-link").click();
  await expect(page).toHaveURL(`/collections/${ROUTE}/books/${BOOK}`);
  await expect(page.getByTestId("page-book")).toBeVisible();
  await expect(page.getByTestId("book-theme-strand")).toBeVisible();

  const themeItem = page.locator(`.book-theme-strand__item[data-theme-key="${THEME}"]`);
  await expect(themeItem).toBeVisible();
  await expect(themeItem).toContainText(THEME_TITLE);
  await expect(themeItem).toContainText(THEME_SUMMARY);
  await themeItem.locator(".book-theme-strand__button").click();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}$`));
  await expect(page.getByRole("heading", { level: 2, name: THEME_TITLE })).toBeVisible();

  const authoredView = page.locator(`.book-theme-reading__authored-views a[href*="preset=${AUTHORED_VIEW_PRESET}"]`).first();
  await expect(authoredView).toBeVisible();
  await expect(authoredView).toHaveAttribute("href", `/collections/${ROUTE}/explore/knowledge-canvas?preset=${AUTHORED_VIEW_PRESET}`);
  await authoredView.click();
  await expect(page).toHaveURL(`/collections/${ROUTE}/explore/knowledge-canvas?preset=${AUTHORED_VIEW_PRESET}`);
  await expect(page.getByTestId("page-explore")).toBeVisible();
  await expect(page.locator(".guided-path")).toBeVisible();
  await expect(page.getByText("从重建动力到掌控流程", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}$`));
  await expect(page.getByRole("heading", { level: 2, name: THEME_TITLE })).toBeVisible();

  const chapterRow = page.locator(".book-theme-reading__chapter-row").filter({ hasText: CHAPTER_TITLE });
  await expect(chapterRow).toBeVisible();
  await chapterRow.click();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}$`));
  const detail = page.getByTestId(`book-theme-reading-detail-${CHAPTER}`);
  await expect(detail).toBeVisible();
  await expect(detail.getByTestId("chapter-digest")).toBeVisible();
  await expect(detail).toContainText(NODE);

  const sourceLink = detail.locator(`a[href*="chapter=${CHAPTER}"]`).first();
  await expect(sourceLink).toBeVisible();
  await sourceLink.click();
  await expect(page.getByTestId("page-sources")).toBeVisible();
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  await expect(page.locator(".chapter-paragraph--highlighted").first()).toContainText(NODE_SOURCE_TEXT);

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}$`));
  await expect(page.getByTestId(`book-theme-reading-detail-${CHAPTER}`)).toBeVisible();
  await expect(page.getByTestId("chapter-digest")).toBeVisible();

  const nodeRow = page.locator(".book-theme-reading__node").filter({ hasText: NODE }).first();
  await expect(nodeRow).toBeVisible();
  const relationLink = nodeRow.locator(`a[href*="relation=${CROSS_BOOK_RELATION}"]`);
  await expect(relationLink).toHaveAttribute(
    "href",
    `/collections/${ROUTE}/explore/knowledge-canvas?preset=full-graph&book=advantage&book=harvard&relation=${CROSS_BOOK_RELATION}`,
  );
  await relationLink.click();
  await expect(page).toHaveURL(`/collections/${ROUTE}/explore/knowledge-canvas?preset=full-graph&book=advantage&book=harvard&relation=${CROSS_BOOK_RELATION}`);
  await expect(page.getByTestId("page-explore")).toBeVisible();
  await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
  await expect(page.getByTestId("panorama-relation-details")).toContainText("困境与动力重建");
  const panoramaView = page.getByTestId("node-details-view-references").locator(`a[href*="preset=${AUTHORED_VIEW_PRESET}"]`);
  await expect(panoramaView).toBeVisible();
  await panoramaView.click();
  await expect(page).toHaveURL(`/collections/${ROUTE}/explore/knowledge-canvas?preset=${AUTHORED_VIEW_PRESET}`);
  await expect(page.locator(".guided-path")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`/collections/${ROUTE}/explore/knowledge-canvas?preset=full-graph&book=advantage&book=harvard&relation=${CROSS_BOOK_RELATION}`);
  await expect(page.getByTestId("panorama-relation-details")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}$`));
  await expect(page.getByTestId(`book-theme-reading-detail-${CHAPTER}`)).toBeVisible();

  await nodeRow.locator(".book-theme-reading__open-node").click();
  const rail = page.getByRole("complementary");
  await expect(rail).toBeVisible();
  await expect(rail).toHaveAttribute("data-placement", "rail");
  await expect(page.locator(".overlay-backdrop")).toHaveCount(0);
  await expect(rail.getByTestId("node-details-title")).toContainText(NODE);
  const sourcesDisclosure = rail.getByTestId("node-details-disclosure-sources");
  await expect(sourcesDisclosure).toHaveAttribute("open", "");
  await expect(sourcesDisclosure.getByTestId("node-details-sources")).toBeVisible();
  const railSourceLink = sourcesDisclosure.locator(".source-quote-view-chapter");
  await expect(railSourceLink).toBeVisible();
  await railSourceLink.click();
  await expect(page.getByTestId("page-sources")).toBeVisible();
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  await expect(page.locator(".chapter-paragraph--highlighted").first()).toContainText(NODE_SOURCE_TEXT);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}&node=n_1758dd$`));
  await expect(page.getByRole("complementary")).toBeVisible();

  const relationsDisclosure = page.getByRole("complementary").getByTestId("node-details-disclosure-relations");
  await expect(relationsDisclosure).not.toHaveAttribute("open");
  await relationsDisclosure.locator("summary").click();
  await expect(relationsDisclosure).toHaveAttribute("open", "");
  await expect(relationsDisclosure.getByTestId("node-details-relations")).toBeVisible();
  const sameBookRelationAction = relationsDisclosure.getByRole("button", { name: "死胡同与第三方介入" });
  await expect(sameBookRelationAction).toBeVisible();
  await sameBookRelationAction.click();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}&node=n_35ec49$`));
  await expect(page.getByRole("complementary").getByTestId("node-details-title")).toContainText("死胡同与第三方介入");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/collections/${ROUTE}/books/${BOOK}\\?theme=${THEME}&chapter=${CHAPTER}&node=n_1758dd$`));
  await expect(page.getByRole("complementary").getByTestId("node-details-title")).toContainText(NODE);
  await expect(page.getByTestId("node-details-disclosure-sources")).toBeVisible();
});

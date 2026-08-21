import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const productSpec = readFileSync(new URL("../../../docs/product/product-spec.md", import.meta.url), "utf8");

describe("P1-D product contract: multi-format source ingestion", () => {
  it("names the first-batch ready formats and per-book parser identity", () => {
    for (const term of [
      "epub", "pdf_text", "docx", "html",
      ".md .markdown .rst .adoc",
      "sourceFormat", "parserProfile",
      "逐书 parser descriptor",
      "禁止根据本机安装情况静默换后端",
    ]) expect(productSpec).toContain(term);
  });

  it("names the blocked-format boundary without claiming unready capability", () => {
    for (const term of [
      "ocr_required", "layout_profile_required",
      "format_not_enabled", "external_converter_required",
    ]) expect(productSpec).toContain(term);
  });

  it("requires fail-closed confirmed input and one-way legacy authority migration", () => {
    for (const term of [
      "任何一本确认书籍解析失败，run 不得静默跳过后继续发布",
      "LegacyBookAuthorityIdentity",
      "单向迁移",
      "v3",
    ]) expect(productSpec).toContain(term);
  });

  it("fixes the shared metadata fallback, parse-time resource budget and portable physical location", () => {
    for (const term of [
      "metadata-fallback-v1",
      "documentRef",
      "parser_timeout_seconds",
      "max_extracted_characters",
      "physicalLocation",
    ]) expect(productSpec).toContain(term);
  });

  it("keeps MIT attribution and requires real Agent acceptance beyond code E2E", () => {
    for (const term of [
      "MIT License",
      "代码 E2E 通过后仍需真实 Agent acceptance",
      "docs/acceptance/2026-08-08-gate-7.md",
    ]) expect(productSpec).toContain(term);
  });

  it("scopes P1-D completion to the structure-aware parsing layer and paragraph-level ingestion only", () => {
    for (const term of [
      "搜索索引、自动候选连接发现、大图折叠等其余条目仍未开始",
    ]) expect(productSpec).toContain(term);
  });
});

import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { SkillFileTree } from "./SkillFileTree.js";
import { buildSkillTree } from "./skill-tree.js";

beforeAll(async () => {
  await i18nReady;
});

describe("SkillFileTree", () => {
  it("keeps the manifest filename as the chapter label", () => {
    const tree = buildSkillTree([{ path: "books/advantage/chapters/ch07.md", mediaType: "text/markdown" }]);
    render(<SkillFileTree tree={tree} currentPath="" onSelectFile={vi.fn()} />);
    expect(screen.getByRole("button", { name: "ch07.md" })).toBeTruthy();
  });
});

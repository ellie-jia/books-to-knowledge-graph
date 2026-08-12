import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { KnowledgeNode } from "@bkg/schema";
import type { PanoramaTheme } from "./knowledge-panorama-model.js";
import { ThemeDetails } from "./ThemeDetails.js";

const THEME: PanoramaTheme = {
  id: "theme:book-a:focus",
  key: "focus",
  bookKey: "book-a",
  bookTitle: "优势谈判",
  title: "聚焦问题",
  summary: "先看清真正需要解决的谈判问题。",
  nodeIds: ["n-a"],
};
const NODE: KnowledgeNode = {
  id: "n-a",
  type: "claim",
  title: "识别真正问题",
  summary: "概要。",
  bookKey: "book-a",
  sourceKeys: [],
  provenance: "author_explicit",
  titleSource: "curated_label",
};

describe("ThemeDetails", () => {
  it("summarizes a theme and opens one of its source nodes", async () => {
    const user = userEvent.setup();
    const onOpenNode = vi.fn();
    render(<ThemeDetails theme={THEME} nodes={[NODE]} onOpenNode={onOpenNode} />);

    expect(screen.getByRole("heading", { name: "聚焦问题" })).toBeTruthy();
    expect(screen.getByText("优势谈判")).toBeTruthy();
    expect(screen.queryByText("book-a")).toBeNull();
    expect(screen.getByText(THEME.summary)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "识别真正问题" }));
    expect(onOpenNode).toHaveBeenCalledWith("n-a");
  });
});

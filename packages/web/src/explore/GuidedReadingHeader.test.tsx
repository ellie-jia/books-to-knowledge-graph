import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import type { GuidedReadingBase } from "./guided-reading-model.js";
import { GuidedReadingHeader } from "./GuidedReadingHeader.js";

const model = {
  category: "method", title: "打破僵局", purpose: "重新推进", requiredForRelease: true,
  coverage: { kind: "method", stepCount: 4 }, books: [{ key: "a", title: "第一本书", displayIndex: 1, colorToken: "book-1" }],
  roleShape: [{ role: "judgment", count: 2 }, { role: "method", count: 1 }], conclusion: "结论", summary: "总结", conditions: [], limitations: [],
} as GuidedReadingBase;

beforeAll(async () => { await i18nReady; });

describe("GuidedReadingHeader", () => {
  it("renders the shared identity and verdict in order", () => {
    render(<MemoryRouter><GuidedReadingHeader model={model} /></MemoryRouter>);
    expect(screen.getByRole("heading", { level: 1, name: "打破僵局" })).toBeTruthy();
    expect(screen.getByText(/4 步/)).toBeTruthy();
    expect(screen.getByText("目标").parentElement).toHaveTextContent("目标重新推进");
    expect(screen.getByText(/核心视图/)).toBeTruthy();
    expect(screen.getByLabelText("方法路径结构")).toBeTruthy();
    expect(screen.getByText("一句话结论")).toBeTruthy();
  });
});

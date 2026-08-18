import { render, screen } from "@testing-library/react";
import type { RefObject } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { DockedGuidedFigure } from "./DockedGuidedFigure.js";

beforeAll(async () => { await i18nReady; });

describe("DockedGuidedFigure", () => {
  it("keeps the figure in normal flow when the desktop docking geometry is not active", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const pair = { current: null } as RefObject<HTMLDivElement | null>;
    const steps = { current: null } as RefObject<HTMLElement | null>;
    render(<DockedGuidedFigure title="图版" meta="元数据" revealKey={null} activationRegionRef={steps} boundaryRef={pair}>内容</DockedGuidedFigure>);
    expect(screen.getByText("图版")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /收起图版|展开图版/ })).toBeNull();
    vi.unstubAllGlobals();
  });
});

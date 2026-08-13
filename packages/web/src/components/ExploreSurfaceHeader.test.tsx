import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { ExploreSurfaceHeader } from "./ExploreSurfaceHeader.js";

beforeAll(async () => { await i18nReady; });

describe("ExploreSurfaceHeader", () => {
  it("keeps collection identity, tally, and modes in one semantic reading order", () => {
    render(
      <MemoryRouter>
        <ExploreSurfaceHeader
          routeKey="fixture--f00001"
          collectionTitle="谈判知识库"
          collectionDescription="从不同书籍整理出的可检索知识入口。"
          activeMode="topics"
          bookCount={9}
          topicViewCount={18}
          coveredNodeCount={42}
          totalNodeCount={57}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("banner")).toHaveTextContent("谈判知识库");
    expect(screen.getByRole("banner")).toHaveTextContent("9 本书 · 18 个专题视图 · 覆盖 42 / 57 个知识点");
    expect(screen.getByRole("link", { name: /专题索引/ })).toHaveAttribute("aria-current", "page");
  });
});

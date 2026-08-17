import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { CollectionCard, type CollectionCardModel } from "./CollectionCard.js";

const COLLECTION: CollectionCardModel = {
  routeKey: "negotiation-strategy--a13f2c",
  name: "谈判策略",
  description: "比较两本谈判经典在策略节奏、利益分析、信息获取与决策结构上的互补方法。",
  books: [
    { bookKey: "advantage", title: "优势谈判", displayIndex: 1, colorToken: "book-1" },
    { bookKey: "harvard", title: "哈佛商学院谈判课", displayIndex: 2, colorToken: "book-2" },
  ],
  bookCount: 2,
  presentationCount: 5,
  crossBookEdgeCount: 8,
  hasSkill: true,
};

beforeAll(async () => {
  await i18nReady;
});

describe("CollectionCard", () => {
  it("renders one full-row link with main content before visible facts", () => {
    render(
      <MemoryRouter>
        <ul>
          <CollectionCard collection={COLLECTION} />
        </ul>
      </MemoryRouter>,
    );

    const item = screen.getByRole("listitem");
    const link = screen.getByRole("link", { name: /谈判策略/ });
    expect(item).toHaveClass("collection-directory-item");
    expect(item.firstElementChild).toBe(link);
    expect(link).toHaveClass("collection-directory-row");
    expect(link.children).toHaveLength(2);
    expect(link.children[0]).toHaveClass("collection-directory-main");
    expect(link.children[1]).toHaveClass("collection-directory-facts");
    expect(link.querySelector(".collection-directory-main")!.nextElementSibling).toBe(
      link.querySelector(".collection-directory-facts"),
    );
    expect(link.querySelectorAll("a, button, input, select, textarea")).toHaveLength(0);
    expect(item).not.toHaveAttribute("role");
    expect(item.querySelector('[role="button"], [role="link"]')).toBeNull();
  });

  it("shows book, relation, presentation, and skill facts without a card surface", () => {
    render(
      <MemoryRouter>
        <ul>
          <CollectionCard collection={COLLECTION} />
        </ul>
      </MemoryRouter>,
    );

    const facts = screen.getByTestId("collection-card-stats");
    expect(facts).toHaveClass("collection-directory-facts");
    expect(facts).toHaveTextContent("8 个来源可追溯关联");
    expect(facts).toHaveTextContent("2 本书");
    expect(facts).toHaveTextContent("5 个知识展示");
    expect(facts).toHaveTextContent("已生成 Collection Skill");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByTestId("collection-card")).toBeNull();

    const books = screen.getByTestId("collection-card-books");
    expect(books.querySelectorAll(".collection-directory-book")).toHaveLength(2);
    expect(books.querySelector(".collection-directory-book--book-1")).toHaveTextContent("1优势谈判");
    expect(books.querySelector(".collection-directory-book--book-2")).toHaveTextContent("2哈佛商学院谈判课");
  });

  it("keeps the direct single-book destination", () => {
    const singleBook = {
      ...COLLECTION,
      routeKey: "solo-book--b00001",
      bookCount: 1,
      books: [{ bookKey: "solo", title: "孤本", displayIndex: 1, colorToken: "book-1" }],
    };
    render(
      <MemoryRouter>
        <ul>
          <CollectionCard collection={singleBook} />
        </ul>
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /谈判策略/ })).toHaveAttribute(
      "href",
      "/collections/solo-book--b00001/books/solo",
    );
  });
});

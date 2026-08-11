import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { SkillBrowseFile } from "@bkg/schema/src/collection-skill-manifest.js";
import { i18nReady } from "../i18n/index.js";
import { SkillDocument } from "./SkillDocument.js";

beforeAll(async () => {
  await i18nReady;
});

const FILES: readonly SkillBrowseFile[] = [
  { path: "SKILL.md", mediaType: "text/markdown" },
  { path: "modules/stalemate.md", mediaType: "text/markdown" },
  { path: "reference.json", mediaType: "application/json" },
];

function renderMarkdown(content: string, path = "SKILL.md", onNavigate = vi.fn()) {
  render(
    <MemoryRouter>
      <SkillDocument path={path} mediaType="text/markdown" content={content} files={FILES} fragment={null} onNavigate={onNavigate} />
    </MemoryRouter>,
  );
  return { onNavigate };
}

describe("SkillDocument — markdown", () => {
  it("renders ordinary markdown formatting (heading, list, gfm table)", () => {
    renderMarkdown("# 标题\n\n- 条目一\n- 条目二\n\n| A | B |\n|---|---|\n| 1 | 2 |");
    expect(screen.getByRole("heading", { name: "标题" })).toBeTruthy();
    expect(screen.getByText("条目一")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("removes YAML frontmatter instead of rendering it as document content", () => {
    renderMarkdown('---\nname: "sample-skill"\ndescription: "说明"\n---\n# 正文标题');
    expect(screen.getByRole("heading", { name: "正文标题" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /name:/ })).toBeNull();
    expect(screen.queryByText("说明")).toBeNull();
  });

  it("never renders raw HTML — a literal <script> tag stays inert text, not an executable element", () => {
    renderMarkdown("正文 <script>window.__pwned = true;</script> 结尾");
    expect(document.querySelector("script")).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("never renders a raw HTML img tag with an event handler as an executable element", () => {
    renderMarkdown('<img src=x onerror="window.__pwned = true">');
    expect(document.querySelector("img[onerror]")).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("navigates via onNavigate, with the resolved manifest path and no fragment, for a plain internal link", async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderMarkdown("[跳转](modules/stalemate.md)");
    await user.click(screen.getByRole("link", { name: "跳转" }));
    expect(onNavigate).toHaveBeenCalledWith("modules/stalemate.md", null);
  });

  it("resolves a '../' relative link against the current file's directory, not the manifest root", async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderMarkdown("[返回](../SKILL.md)", "modules/stalemate.md");
    await user.click(screen.getByRole("link", { name: "返回" }));
    expect(onNavigate).toHaveBeenCalledWith("SKILL.md", null);
  });

  it("passes the fragment through for an internal link that also targets a heading", async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderMarkdown("[看小节](modules/stalemate.md#背景)");
    await user.click(screen.getByRole("link", { name: "看小节" }));
    expect(onNavigate).toHaveBeenCalledWith("modules/stalemate.md", "背景");
  });

  it("rejects '../' traversal past the manifest root as unavailable, never calling onNavigate", async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderMarkdown("[越界](../../etc/passwd)");
    expect(screen.queryByRole("link", { name: "越界" })).toBeNull();
    expect(screen.getByTestId("skill-link-unavailable")).toBeTruthy();
    await user.click(screen.getByTestId("skill-link-unavailable"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("rejects an external URL as unavailable and never fetches it", async () => {
    renderMarkdown("[外部](https://example.com/x)");
    expect(screen.queryByRole("link", { name: "外部" })).toBeNull();
    expect(screen.getByTestId("skill-link-unavailable")).toBeTruthy();
  });

  it("rejects an absolute path as unavailable", () => {
    renderMarkdown("[绝对路径](/etc/passwd)");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("skill-link-unavailable")).toBeTruthy();
  });

  it("rejects a link to a real file outside the manifest as unavailable", () => {
    renderMarkdown("[清单外](modules/not-in-manifest.md)");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("skill-link-unavailable")).toBeTruthy();
  });

  it("URL-decodes a percent-encoded internal link before resolving it against the manifest", async () => {
    const user = userEvent.setup();
    const { onNavigate } = renderMarkdown("[跳转](modules%2Fstalemate.md)");
    await user.click(screen.getByRole("link", { name: "跳转" }));
    expect(onNavigate).toHaveBeenCalledWith("modules/stalemate.md", null);
  });

  it("never renders a real <img> element — always an explicit unavailable marker instead", () => {
    renderMarkdown("![占位](https://example.com/pixel.png)");
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByTestId("skill-image-unavailable")).toBeTruthy();
  });
});

describe("SkillDocument — json", () => {
  function renderJson(content: string) {
    render(
      <SkillDocument path="reference.json" mediaType="application/json" content={content} files={FILES} fragment={null} onNavigate={vi.fn()} />,
    );
  }

  it("pretty-prints valid JSON inside a pre/code block", () => {
    renderJson('{"a":1,"b":[2,3]}');
    const code = screen.getByTestId("skill-json-content");
    expect(code.textContent).toContain('"a": 1');
    expect(code.tagName).toBe("CODE");
    expect(code.closest("pre")).toBeTruthy();
  });

  it("shows a corruption error for invalid JSON instead of rendering it as markdown or swallowing the error", () => {
    renderJson("{not valid json");
    expect(screen.getByTestId("skill-json-corrupted")).toBeTruthy();
    expect(screen.queryByTestId("skill-json-content")).toBeNull();
    // Never silently falls through to the markdown renderer for malformed JSON.
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("SkillDocument — yaml", () => {
  it("renders openai metadata as inert preformatted text", () => {
    render(
      <SkillDocument
        path="agents/openai.yaml"
        mediaType="application/yaml"
        content={'interface:\n  default_prompt: "[link](https://example.com) <script>window.__yamlPwned = true</script>"'}
        files={[...FILES, { path: "agents/openai.yaml", mediaType: "application/yaml" }]}
        fragment={null}
        onNavigate={vi.fn()}
      />,
    );
    expect(screen.getByTestId("skill-yaml-content").textContent).toContain("default_prompt");
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect((window as unknown as { __yamlPwned?: boolean }).__yamlPwned).toBeUndefined();
  });
});

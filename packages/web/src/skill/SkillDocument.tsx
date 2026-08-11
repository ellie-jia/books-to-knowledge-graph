import type { SkillBrowseFile } from "@bkg/schema/src/collection-skill-manifest.js";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import Markdown, { type Components } from "react-markdown";
import { Link } from "react-router-dom";
import remarkGfm from "remark-gfm";
import { resolveSkillLink } from "../data/skill-path.js";
import { parseSkillFrontmatter } from "./skill-frontmatter.js";

export type SkillDocumentProps = {
  readonly path: string;
  readonly mediaType: SkillBrowseFile["mediaType"];
  readonly content: string;
  readonly files: readonly SkillBrowseFile[];
  /** The current file's target heading, if the link that opened it named one. */
  readonly fragment: string | null;
  readonly onNavigate: (path: string, fragment: string | null) => void;
};

function nodeToText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (node !== null && typeof node === "object" && "props" in node) {
    return nodeToText((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

/** GitHub-style heading slug: Unicode letters/numbers survive, everything else collapses to "-". */
function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

/**
 * 一份 Markdown 内会出现重复标题文本（例如两个"示例"）——像 GitHub 一样给重复项追加序号，
 * 保证每个标题 id 在同一份文档内唯一，`fragment` 滚动才不会永远命中第一个。
 */
function useHeadingIdFactory(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = slugifyHeading(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
}

function UnavailableLink({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <span className="skill-link-unavailable" data-testid="skill-link-unavailable">
      {children}
      <span className="skill-unavailable-badge">{t("common:skill.unavailable")}</span>
    </span>
  );
}

function SkillMarkdownView({
  path,
  content,
  files,
  onNavigate,
}: {
  path: string;
  content: string;
  files: readonly SkillBrowseFile[];
  onNavigate: (path: string, fragment: string | null) => void;
}) {
  const { t } = useTranslation();
  const nextHeadingId = useHeadingIdFactory();

  const components: Components = {
    // Raw HTML in the source markdown is never enabled (no rehype-raw plugin) — react-markdown
    // already renders it as inert escaped text, so no custom handling is needed for that case.
    a({ href, children }) {
      if (!href) return <span>{children}</span>;
      const resolution = resolveSkillLink(path, href, files);
      if (resolution.kind === "unsafe") return <UnavailableLink>{children}</UnavailableLink>;
      return (
        <Link
          to={{
            search: `?file=${encodeURIComponent(resolution.path)}`,
            ...(resolution.fragment !== null ? { hash: resolution.fragment } : {}),
          }}
          onClick={(event) => {
            event.preventDefault();
            onNavigate(resolution.path, resolution.fragment);
          }}
        >
          {children}
        </Link>
      );
    },
    // Never a real <img> — a Skill file could reference any external or off-manifest URL, and
    // browsing it must never trigger a network request outside the manifest whitelist.
    img({ alt }) {
      return (
        <span className="skill-image-unavailable" data-testid="skill-image-unavailable">
          {t("common:skill.imageUnavailable")}
          {alt ? <span className="skill-image-alt">{alt}</span> : null}
        </span>
      );
    },
    h1: ({ children }) => <h1 id={nextHeadingId(nodeToText(children))}>{children}</h1>,
    h2: ({ children }) => <h2 id={nextHeadingId(nodeToText(children))}>{children}</h2>,
    h3: ({ children }) => <h3 id={nextHeadingId(nodeToText(children))}>{children}</h3>,
    h4: ({ children }) => <h4 id={nextHeadingId(nodeToText(children))}>{children}</h4>,
    h5: ({ children }) => <h5 id={nextHeadingId(nodeToText(children))}>{children}</h5>,
    h6: ({ children }) => <h6 id={nextHeadingId(nodeToText(children))}>{children}</h6>,
  };

  return (
    // The default urlTransform's own "safe protocol" allowlist is a second, independent safety
    // decision we don't want layered on top of ours — resolveSkillLink (via the `a` component
    // above) is the single source of truth for which hrefs are safe, so pass every href through
    // unmodified rather than letting two different allowlists disagree. (Non-ASCII fragments like
    // "#背景" arrive here already percent-encoded by the Markdown parser itself, independent of
    // this option — resolveSkillLink's decodeFragment step is what actually undoes that.)
    <Markdown remarkPlugins={[remarkGfm]} components={components} urlTransform={(url) => url}>
      {content}
    </Markdown>
  );
}

function SkillJsonView({ content }: { content: string }) {
  const { t } = useTranslation();
  let formatted: string;
  try {
    formatted = JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return <p data-testid="skill-json-corrupted">{t("common:skill.jsonCorrupted")}</p>;
  }
  return (
    <pre>
      <code data-testid="skill-json-content">{formatted}</code>
    </pre>
  );
}

/**
 * 只读渲染一份已加载的 Skill 文件正文（规格 §6.9）。Markdown 不启用 raw HTML；内部链接只有
 * 解析到清单内安全路径才可点击，否则显示明确的不可用标记；`<img>` 永不真正发起网络请求。
 * JSON 只做 `JSON.parse` 后格式化展示，损坏的产物报错而不是当作 Markdown 或吞掉异常。
 */
export function SkillDocument({ path, mediaType, content, files, fragment, onNavigate }: SkillDocumentProps) {
  useEffect(() => {
    if (fragment === null) return;
    document.getElementById(fragment)?.scrollIntoView();
  }, [path, fragment]);

  if (mediaType === "application/json") return <SkillJsonView content={content} />;
  return <SkillMarkdownView path={path} content={parseSkillFrontmatter(content).body} files={files} onNavigate={onNavigate} />;
}

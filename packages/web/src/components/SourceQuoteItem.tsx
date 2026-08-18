import type { SourceSpan } from "@bkg/schema";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isAbortError } from "../data/fetch-json.js";
import {
  getLocalSourceAvailability,
  loadLocalChapter,
  type LocalSourceAvailability,
} from "../data/local-source-availability.js";

type ProbeState =
  | { readonly status: "loading" }
  | { readonly status: "resolved"; readonly availability: LocalSourceAvailability }
  | { readonly status: "error" };

type ContextParagraph = { readonly anchorId: string; readonly order: number; readonly text: string };

type ContextState =
  | { readonly status: "closed" }
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly paragraphs: readonly ContextParagraph[] }
  | { readonly status: "error" };

const CONTEXT_RADIUS = 2;

/** ±2 段落窗口，不是整章——"展开前后文"只给 anchor span 周边语境，完整正文入口是"查看本章"。 */
function selectContextParagraphs(
  paragraphs: readonly ContextParagraph[],
  anchorIds: readonly string[],
): readonly ContextParagraph[] {
  const anchorSet = new Set(anchorIds);
  const anchorOrders = paragraphs.filter((paragraph) => anchorSet.has(paragraph.anchorId)).map((p) => p.order);
  const minOrder = Math.min(...anchorOrders) - CONTEXT_RADIUS;
  const maxOrder = Math.max(...anchorOrders) + CONTEXT_RADIUS;
  return paragraphs.filter((paragraph) => paragraph.order >= minOrder && paragraph.order <= maxOrder);
}

/**
 * 限长 portable quote 打开卡片后一步即可见（规格"两步内"要求），本组件只负责它下面
 * 那一层可选的完整原文入口：展开前后文（±2 段落，只存在于 state）和查看本章链接。
 * 两者都要先通过 §8.7 的运行时三态门槛，probe 结果按来源所在书缓存在 Task 10 的模块级 Map。
 */
export function SourceQuoteItem({
  source,
  localSourceFingerprint,
  routeKey,
  variant = "default",
}: {
  source: SourceSpan;
  /** `null` for ai_synthesis nodes: no book means no local source to probe or expand into. */
  localSourceFingerprint: string | null;
  routeKey: string;
  variant?: "default" | "panorama";
}) {
  const { t } = useTranslation();
  const [probe, setProbe] = useState<ProbeState>({ status: "loading" });
  const [context, setContext] = useState<ContextState>({ status: "closed" });
  const contextAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (localSourceFingerprint === null) return;
    let cancelled = false;
    getLocalSourceAvailability(source.bookKey, localSourceFingerprint)
      .then((availability) => {
        if (!cancelled) setProbe({ status: "resolved", availability });
      })
      .catch(() => {
        if (!cancelled) setProbe({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [source.bookKey, localSourceFingerprint]);

  useEffect(() => {
    return () => {
      contextAbortRef.current?.abort();
    };
  }, []);

  async function handleToggleContext(): Promise<void> {
    if (context.status === "loaded") {
      setContext({ status: "closed" });
      return;
    }
    if (probe.status !== "resolved" || probe.availability.state !== "ready") return;
    const ready = probe.availability;

    const controller = new AbortController();
    contextAbortRef.current = controller;
    setContext({ status: "loading" });
    try {
      const chapter = await loadLocalChapter(ready, source.chapterKey, controller.signal);
      setContext({ status: "loaded", paragraphs: selectContextParagraphs(chapter.paragraphs, source.anchorIds) });
    } catch (error) {
      if (isAbortError(error)) return;
      setContext({ status: "error" });
    }
  }

  const ready = probe.status === "resolved" && probe.availability.state === "ready";
  const disabledReason =
    probe.status === "error"
      ? t("common:nodeDetails.sourceCorrupted")
      : probe.status === "resolved" && probe.availability.state === "unavailable"
        ? t("common:nodeDetails.sourceUnavailable")
        : probe.status === "resolved" && probe.availability.state === "mismatch"
          ? t("common:nodeDetails.sourceMismatch")
          : null;

  if (variant === "panorama") {
    return (
      <li className="source-quote-item source-quote-item--panorama" data-testid="source-quote-item">
        <p className="source-quote-meta">
          {source.display.chapterLabel} ·{" "}
          {t("knowledge:source.paragraphRange", {
            start: source.display.paragraphStart,
            end: source.display.paragraphEnd,
          })}
        </p>
        <blockquote className="source-quote">{source.quote}</blockquote>
        {disabledReason ? <p role="status" className="source-quote-disabled-reason">{disabledReason}</p> : null}
        {ready ? (
          <Link
            to={`/collections/${routeKey}/sources?book=${encodeURIComponent(source.bookKey)}&chapter=${encodeURIComponent(source.chapterKey)}&source=${encodeURIComponent(source.key)}`}
            className="source-quote-open"
          >
            {t("common:panorama.openSource")}
          </Link>
        ) : null}
      </li>
    );
  }

  return (
    <li className="source-quote-item" data-testid="source-quote-item">
      {/* 样张 .src 的顺序是先定位、后引文：quote 是限长校验片段不是完整引用，
          先说清它在哪一章第几段，读起来才知道自己在看什么。 */}
      <p className="source-quote-meta">
        {source.display.chapterLabel} ·{" "}
        {t("knowledge:source.paragraphRange", {
          start: source.display.paragraphStart,
          end: source.display.paragraphEnd,
        })}{" "}
        <span className="source-quote-span">
          {t("knowledge:source.paragraphCount", {
            count: source.display.paragraphEnd - source.display.paragraphStart + 1,
          })}
        </span>
      </p>
      <blockquote className="source-quote">{source.quote}</blockquote>

      {disabledReason ? (
        <p role="status" className="source-quote-disabled-reason" data-testid="source-quote-disabled-reason">
          {disabledReason}
        </p>
      ) : null}

      {localSourceFingerprint === null ? null : (
        <div className="source-quote-actions">
          <button
            type="button"
            onClick={() => void handleToggleContext()}
            disabled={!ready || context.status === "loading"}
          >
            {context.status === "loaded" ? t("common:nodeDetails.collapseContext") : t("common:nodeDetails.expandContext")}
          </button>
          {ready ? (
            <Link
              to={`/collections/${routeKey}/sources?book=${encodeURIComponent(source.bookKey)}&chapter=${encodeURIComponent(source.chapterKey)}&source=${encodeURIComponent(source.key)}`}
              className="source-quote-view-chapter"
            >
              {t("common:nodeDetails.viewChapter")}
            </Link>
          ) : (
            <button type="button" className="source-quote-view-chapter" disabled>
              {t("common:nodeDetails.viewChapter")}
            </button>
          )}
        </div>
      )}

      {context.status === "loading" ? <p role="status">{t("common:nodeDetails.contextLoading")}</p> : null}
      {context.status === "error" ? <p role="status">{t("common:nodeDetails.contextLoadFailed")}</p> : null}
      {context.status === "loaded" ? (
        <div className="source-quote-context" data-testid="source-quote-context">
          {context.paragraphs.map((paragraph) => (
            <p key={paragraph.anchorId} data-anchor-match={source.anchorIds.includes(paragraph.anchorId)}>
              {paragraph.text}
            </p>
          ))}
        </div>
      ) : null}
    </li>
  );
}

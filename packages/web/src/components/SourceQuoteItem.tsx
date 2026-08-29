import type { SourceSpan } from "@bkg/schema";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  getLocalSourceAvailability,
  type LocalSourceAvailability,
} from "../data/local-source-availability.js";
import { formatPhysicalLocation } from "../sources/format-physical-location.js";

type ProbeState =
  | { readonly status: "loading" }
  | { readonly status: "resolved"; readonly availability: LocalSourceAvailability }
  | { readonly status: "error" };

/**
 * 限长 portable quote 打开卡片后一步即可见（规格"两步内"要求），本组件只负责它下面
 * 那一层完整原文入口。查看本章会进入 Source reader、定位并高亮全部 anchor，避免在
 * 节点详情里再维护一个与完整章节阅读重复的局部上下文窗口。
 * 入口要先通过 §8.7 的运行时三态门槛，probe 结果按来源所在书缓存在模块级 Map。
 */
export function SourceQuoteItem({
  source,
  localSourceFingerprint,
  routeKey,
  variant = "default",
}: {
  source: SourceSpan;
  /** `null` for ai_synthesis nodes: no book means no local source to probe or link into. */
  localSourceFingerprint: string | null;
  routeKey: string;
  variant?: "default" | "panorama";
}) {
  const { t } = useTranslation();
  const [probe, setProbe] = useState<ProbeState>({ status: "loading" });

  useEffect(() => {
    if (localSourceFingerprint === null) return;
    let cancelled = false;
    getLocalSourceAvailability(routeKey, source.bookKey, localSourceFingerprint)
      .then((availability) => {
        if (!cancelled) setProbe({ status: "resolved", availability });
      })
      .catch(() => {
        if (!cancelled) setProbe({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [routeKey, source.bookKey, localSourceFingerprint]);

  const locationText =
    formatPhysicalLocation(source.display.physicalLocation, t) ??
    t("knowledge:source.paragraphRange", {
      start: source.display.paragraphStart,
      end: source.display.paragraphEnd,
    });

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
          {source.display.chapterLabel} · {locationText}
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
        {source.display.chapterLabel} · {locationText}{" "}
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
    </li>
  );
}

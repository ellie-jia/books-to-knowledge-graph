import type { BookRuntime, ChapterDigestRuntime } from "@bkg/schema";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { loadChapterDigest } from "../data/runtime-data.js";
import { isAbortError } from "../data/fetch-json.js";

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly digest: ChapterDigestRuntime }
  | { readonly status: "unavailable" }
  | { readonly status: "error" };

export type ChapterDigestSourceLabel = {
  readonly chapterLabel: string;
  readonly paragraphStart: number;
  readonly paragraphEnd: number;
};

function SourceKeys({
  keys,
  hrefFor,
  labels,
  formatLabel,
  fallbackLabel,
}: {
  readonly keys: readonly string[];
  readonly hrefFor: (key: string) => string;
  readonly labels?: ReadonlyMap<string, ChapterDigestSourceLabel>;
  readonly formatLabel: (label: ChapterDigestSourceLabel) => string;
  readonly fallbackLabel: string;
}) {
  return <span className="chapter-digest-sources">{keys.map((key, index) => (
    <span key={key}>{index > 0 ? ", " : null}<Link to={hrefFor(key)}>{labels?.get(key) ? formatLabel(labels.get(key)!) : fallbackLabel}</Link></span>
  ))}</span>;
}

export function ChapterDigest({
  bookKey,
  chapter,
  routeKey,
  availableSourceKeys,
  sourceLabels,
  nodeLabels,
  onOpenNode,
  showPromotedNodes = true,
}: {
  readonly bookKey: string;
  readonly chapter: BookRuntime["outline"][number];
  readonly routeKey: string;
  readonly availableSourceKeys: ReadonlySet<string>;
  readonly sourceLabels?: ReadonlyMap<string, ChapterDigestSourceLabel>;
  readonly nodeLabels?: ReadonlyMap<string, string>;
  readonly onOpenNode?: (nodeId: string) => void;
  readonly showPromotedNodes?: boolean;
}) {
  const { t } = useTranslation();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<LoadState>({ status: chapter.digestState === "ready" ? "loading" : "unavailable" });

  useEffect(() => {
    if (chapter.digestState === "unavailable") {
      setState({ status: "unavailable" });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading" });
    loadChapterDigest(routeKey, bookKey, chapter.chapterKey, controller.signal)
      .then((digest) => setState({ status: "ready", digest }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [routeKey, bookKey, chapter.chapterKey, chapter.digestState, retry]);

  if (state.status === "loading") {
    return <section aria-live="polite" data-testid="chapter-digest-loading"><h3>{t("common:chapterDigest.title")}</h3><p>{t("common:chapterDigest.loading")}</p></section>;
  }
  if (state.status === "unavailable") {
    const chapterHref = `/collections/${encodeURIComponent(routeKey)}/sources?book=${encodeURIComponent(bookKey)}&chapter=${encodeURIComponent(chapter.chapterKey)}`;
    return <section aria-live="polite" data-testid="chapter-digest-unavailable"><h3>{t("common:chapterDigest.title")}</h3><p>{t("common:chapterDigest.unavailable")}</p><Link to={chapterHref}>{t("common:bookMap.viewFullChapter")}</Link></section>;
  }
  if (state.status === "error") {
    return <section role="alert" data-testid="chapter-digest-error"><h3>{t("common:chapterDigest.title")}</h3><p>{t("common:chapterDigest.error")}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>{t("common:chapterDigest.retry")}</button></section>;
  }

  const digest = state.digest;
  const allSourceKeys = [
    ...digest.summary.sourceKeys,
    ...digest.concepts.flatMap((item) => item.sourceKeys),
    ...digest.methods.flatMap((item) => [
      ...item.sourceKeys,
      ...item.limitations.flatMap((limitation) => limitation.sourceKeys),
    ]),
    ...digest.mechanisms.flatMap((item) => item.sourceKeys),
    ...digest.conditions.flatMap((item) => item.sourceKeys),
    ...digest.limitations.flatMap((item) => item.sourceKeys),
  ];
  const missingSourceKey = allSourceKeys.find((key) => !availableSourceKeys.has(key));
  if (missingSourceKey) throw new Error(`Chapter Digest references unknown source: ${missingSourceKey}`);
  const sourceHref = (sourceKey: string) =>
    `/collections/${encodeURIComponent(routeKey)}/sources?book=${encodeURIComponent(bookKey)}&chapter=${encodeURIComponent(chapter.chapterKey)}&source=${encodeURIComponent(sourceKey)}`;
  const sourceLabel = (label: ChapterDigestSourceLabel) => t("common:chapterDigest.sourceLocation", {
    chapter: label.chapterLabel,
    start: label.paragraphStart,
    end: label.paragraphEnd,
  });
  const fallbackSourceLabel = t("common:chapterDigest.sourceLocationUnavailable");
  const sourceKeys = (keys: readonly string[]) => (
    <SourceKeys
      keys={keys}
      hrefFor={sourceHref}
      {...(sourceLabels ? { labels: sourceLabels } : {})}
      formatLabel={(label) => sourceLabel(label) || fallbackSourceLabel}
      fallbackLabel={fallbackSourceLabel}
    />
  );
  const semanticItems = [
    ...digest.concepts.map((item) => ({ key: item.key, title: item.term, body: item.definition, sourceKeys: item.sourceKeys, promotedNodeIds: item.promotedNodeIds })),
    ...digest.mechanisms.map((item) => ({ key: item.key, title: item.title, body: item.explanation, sourceKeys: item.sourceKeys, promotedNodeIds: item.promotedNodeIds })),
    ...digest.conditions.map((item) => ({ key: item.key, title: item.key, body: item.text, sourceKeys: item.sourceKeys, promotedNodeIds: item.promotedNodeIds })),
    ...digest.limitations.map((item) => ({ key: item.key, title: item.key, body: item.text, sourceKeys: item.sourceKeys, promotedNodeIds: item.promotedNodeIds })),
  ];
  const promotedNodeIds = [...new Set([
    ...semanticItems.flatMap((item) => item.promotedNodeIds),
    ...digest.methods.flatMap((method) => [
      ...method.promotedNodeIds,
      ...method.limitations.flatMap((limitation) => limitation.promotedNodeIds),
    ]),
  ])].sort();
  return (
    <section className="chapter-digest" data-testid="chapter-digest">
      <h3>{t("common:chapterDigest.title")}</h3>
      <p data-testid="chapter-digest-summary">{digest.summary.text}</p>
      <p><strong>{t("common:chapterDigest.sources")}</strong> {sourceKeys(digest.summary.sourceKeys)}</p>
      {semanticItems.length > 0 ? <section><h4>{t("common:chapterDigest.semanticUnits")}</h4><ul>{semanticItems.map((item) => <li key={item.key}><strong>{item.title}</strong>: {item.body} {sourceKeys(item.sourceKeys)}</li>)}</ul></section> : null}
      {digest.methods.length > 0 ? <section><h4>{t("common:chapterDigest.methods")}</h4>{digest.methods.map((method) => <article key={method.key}><h5>{method.title}</h5><p><strong>{t("common:chapterDigest.when")}</strong> {method.whenToUse}</p><ol>{method.how.map((step, index) => <li key={`${method.key}-${index}`}>{step}</li>)}</ol><p><strong>{t("common:chapterDigest.why")}</strong> {method.whyItWorks}</p><p><strong>{t("common:chapterDigest.sources")}</strong> {sourceKeys(method.sourceKeys)}</p>{method.limitations.length > 0 ? <ul>{method.limitations.map((limitation) => <li key={limitation.key}>{limitation.text} {sourceKeys(limitation.sourceKeys)}</li>)}</ul> : null}</article>)}</section> : null}
      {showPromotedNodes ? <section><h4>{t("common:chapterDigest.promotedNodes")}</h4>{promotedNodeIds.length > 0 ? promotedNodeIds.map((nodeId) => <button type="button" key={nodeId} onClick={() => onOpenNode?.(nodeId)}>{nodeLabels?.get(nodeId) ?? t("common:chapterDigest.knowledgePoint")}</button>) : <p>{t("common:chapterDigest.noPromotedNodes")}</p>}</section> : null}
    </section>
  );
}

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

function SourceKeys({ keys, hrefFor }: { readonly keys: readonly string[]; readonly hrefFor: (key: string) => string }) {
  return <span className="chapter-digest-sources">{keys.map((key, index) => (
    <span key={key}>{index > 0 ? ", " : null}<Link to={hrefFor(key)}>{key}</Link></span>
  ))}</span>;
}

export function ChapterDigest({
  bookKey,
  chapter,
  routeKey,
  availableSourceKeys,
  onOpenNode,
}: {
  readonly bookKey: string;
  readonly chapter: BookRuntime["outline"][number];
  readonly routeKey: string;
  readonly availableSourceKeys: ReadonlySet<string>;
  readonly onOpenNode?: (nodeId: string) => void;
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
    loadChapterDigest(bookKey, chapter.chapterKey, controller.signal)
      .then((digest) => setState({ status: "ready", digest }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [bookKey, chapter.chapterKey, chapter.digestState, retry]);

  if (state.status === "loading") {
    return <section aria-live="polite" data-testid="chapter-digest-loading"><h3>{t("common:chapterDigest.title")}</h3><p>{t("common:chapterDigest.loading")}</p></section>;
  }
  if (state.status === "unavailable") {
    return <section aria-live="polite" data-testid="chapter-digest-unavailable"><h3>{t("common:chapterDigest.title")}</h3><p>{t("common:chapterDigest.unavailable")}</p></section>;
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
      <p><strong>{t("common:chapterDigest.sources")}</strong> <SourceKeys keys={digest.summary.sourceKeys} hrefFor={sourceHref} /></p>
      {semanticItems.length > 0 ? <section><h4>{t("common:chapterDigest.semanticUnits")}</h4><ul>{semanticItems.map((item) => <li key={item.key}><strong>{item.title}</strong>: {item.body} <SourceKeys keys={item.sourceKeys} hrefFor={sourceHref} /></li>)}</ul></section> : null}
      {digest.methods.length > 0 ? <section><h4>{t("common:chapterDigest.methods")}</h4>{digest.methods.map((method) => <article key={method.key}><h5>{method.title}</h5><p><strong>{t("common:chapterDigest.when")}</strong> {method.whenToUse}</p><ol>{method.how.map((step, index) => <li key={`${method.key}-${index}`}>{step}</li>)}</ol><p><strong>{t("common:chapterDigest.why")}</strong> {method.whyItWorks}</p><p><strong>{t("common:chapterDigest.sources")}</strong> <SourceKeys keys={method.sourceKeys} hrefFor={sourceHref} /></p>{method.limitations.length > 0 ? <ul>{method.limitations.map((limitation) => <li key={limitation.key}>{limitation.text} <SourceKeys keys={limitation.sourceKeys} hrefFor={sourceHref} /></li>)}</ul> : null}</article>)}</section> : null}
      <section><h4>{t("common:chapterDigest.promotedNodes")}</h4>{promotedNodeIds.length > 0 ? promotedNodeIds.map((nodeId) => <button type="button" key={nodeId} onClick={() => onOpenNode?.(nodeId)}>{nodeId}</button>) : <p>{t("common:chapterDigest.noPromotedNodes")}</p>}</section>
    </section>
  );
}

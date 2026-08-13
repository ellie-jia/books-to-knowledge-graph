import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { useTranslation } from "react-i18next";

export type DockedGuidedFigureProps = {
  readonly title: string;
  readonly meta: string;
  readonly revealKey: string | null;
  readonly activationRegionRef: RefObject<HTMLElement | null>;
  readonly boundaryRef: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
};

export function DockedGuidedFigure({ title, meta, revealKey, activationRegionRef, boundaryRef, children }: DockedGuidedFigureProps) {
  const { t } = useTranslation();
  const desktop = useMediaQuery("(min-width: 64rem)");
  const figureRef = useRef<HTMLElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const [docked, setDocked] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [figureHeight, setFigureHeight] = useState(0);

  const measure = useCallback(() => {
    if (!desktop || !figureRef.current || !sentinelRef.current || !activationRegionRef.current || !boundaryRef.current) {
      setDocked(false);
      if (placeholderRef.current) placeholderRef.current.style.removeProperty("height");
      return;
    }
    const rootGap = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-4")) || 0;
    const figureRect = figureRef.current.getBoundingClientRect();
    const sentinelRect = sentinelRef.current.getBoundingClientRect();
    const stepsRect = activationRegionRef.current.getBoundingClientRect();
    const pairRect = boundaryRef.current.getBoundingClientRect();
    const dockTop = window.innerHeight - figureRect.height - rootGap;
    const shouldDock = sentinelRect.top > window.innerHeight
      && stepsRect.top < dockTop
      && stepsRect.bottom + rootGap > dockTop
      && pairRect.top < window.innerHeight
      && pairRect.bottom > dockTop;
    setFigureHeight(figureRect.height);
    setDocked(shouldDock);
    if (placeholderRef.current) {
      if (shouldDock) placeholderRef.current.style.height = `${figureRect.height}px`;
      else placeholderRef.current.style.removeProperty("height");
    }
  }, [activationRegionRef, boundaryRef, desktop]);

  useEffect(() => {
    if (revealKey !== null) setExpanded(true);
  }, [revealKey]);

  useEffect(() => {
    if (!desktop) {
      setDocked(false);
      return;
    }
    const figure = figureRef.current;
    const sentinel = sentinelRef.current;
    const activation = activationRegionRef.current;
    const boundary = boundaryRef.current;
    if (!figure || !sentinel || !activation || !boundary) return;
    const resizeObserver = new ResizeObserver(() => measure());
    resizeObserver.observe(figure);
    resizeObserver.observe(boundary);
    const intersectionObserver = new IntersectionObserver(() => measure(), { threshold: [0, 1] });
    intersectionObserver.observe(sentinel);
    intersectionObserver.observe(activation);
    intersectionObserver.observe(boundary);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    measure();
    return () => {
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      if (placeholderRef.current) placeholderRef.current.style.removeProperty("height");
    };
  }, [activationRegionRef, boundaryRef, desktop, measure]);

  return <div className="guided-figure-slot">
    <div ref={placeholderRef} className="guided-figure-placeholder" aria-hidden="true" />
    <div ref={sentinelRef} className="guided-figure-natural-sentinel" aria-hidden="true" />
    <figure ref={figureRef} className={`guided-figure${docked ? " is-docked" : ""}${docked && !expanded ? " is-collapsed" : ""}`} style={docked ? { blockSize: expanded ? `${figureHeight}px` : undefined } : undefined}>
      <figcaption className="guided-figure-heading"><span><strong>{title}</strong><small>{meta}</small></span>{docked ? <button type="button" onClick={() => setExpanded((value) => !value)} aria-label={expanded ? t("common:guided.collapseFigure") : t("common:guided.expandFigure")}>{expanded ? t("common:guided.collapseFigure") : t("common:guided.expandFigure")}</button> : null}</figcaption>
      {expanded || !docked ? <div className="guided-figure-content">{children}</div> : null}
    </figure>
  </div>;
}

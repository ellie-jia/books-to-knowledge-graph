import { useTranslation } from "react-i18next";
import type { KnowledgeEdgeType } from "@bkg/schema";
import { PROVENANCE_KEYS } from "../components/KnowledgeNodeCard.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { CanvasFocus } from "./focus-model.js";

export type CanvasControlsBook = {
  readonly bookKey: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly colorToken: string;
};

export type CanvasControlsProps = {
  readonly focus: CanvasFocus;
  readonly onChange: (focus: CanvasFocus) => void;
  readonly books: readonly CanvasControlsBook[];
  readonly relationTypes: readonly KnowledgeEdgeType[];
};

const PROVENANCE_OPTIONS = Object.keys(PROVENANCE_KEYS) as ReadonlyArray<keyof typeof PROVENANCE_KEYS>;

/**
 * Three independent fieldset/radio groups, one per focus dimension (规格 §6.4「聚焦规则」/
 * §6.6「画布聚焦交互」): book, content (provenance), and relation (书内关系/跨书关联— the
 * wireframe's fixed pair, not a dynamic per-semantic-type list). These never remove anything;
 * every option only changes which nodes/edges `applyCanvasFocus` emphasizes.
 */
export function CanvasControls({ focus, onChange, books, relationTypes }: CanvasControlsProps) {
  const { t } = useTranslation();

  return (
    <div className="canvas-controls">
      <fieldset className="canvas-controls-group">
        <legend>{t("common:canvas.focusBookLegend")}</legend>
        <label>
          <input
            type="radio"
            name="canvas-focus-book"
            checked={focus.bookKey === null}
            onChange={() => onChange({ ...focus, bookKey: null })}
          />
          {t("common:canvas.focusAll")}
        </label>
        {books.map((book) => (
          <label key={book.bookKey} className={`canvas-controls-book canvas-controls-book--${book.colorToken}`}>
            <input
              type="radio"
              name="canvas-focus-book"
              checked={focus.bookKey === book.bookKey}
              onChange={() => onChange({ ...focus, bookKey: book.bookKey })}
            />
            {t("knowledge:nodeCard.bookIndexLabel", { index: book.displayIndex })} · {book.title}
          </label>
        ))}
      </fieldset>

      <fieldset className="canvas-controls-group">
        <legend>{t("common:canvas.focusContentLegend")}</legend>
        <label>
          <input
            type="radio"
            name="canvas-focus-content"
            checked={focus.provenance === null}
            onChange={() => onChange({ ...focus, provenance: null })}
          />
          {t("common:canvas.focusAll")}
        </label>
        {PROVENANCE_OPTIONS.map((provenance) => (
          <label key={provenance}>
            <input
              type="radio"
              name="canvas-focus-content"
              checked={focus.provenance === provenance}
              onChange={() => onChange({ ...focus, provenance })}
            />
            {t(PROVENANCE_KEYS[provenance])}
          </label>
        ))}
      </fieldset>

      <fieldset className="canvas-controls-group">
        <legend>{t("common:canvas.focusRelationLegend")}</legend>
        <label>
          <input
            type="radio"
            name="canvas-focus-relation"
            checked={focus.relation === null}
            onChange={() => onChange({ ...focus, relation: null })}
          />
          {t("common:canvas.focusAll")}
        </label>
        <label>
          <input
            type="radio"
            name="canvas-focus-relation"
            checked={focus.relation === "internal"}
            onChange={() => onChange({ ...focus, relation: "internal" })}
          />
          {t("common:canvas.focusInternal")}
        </label>
        <label>
          <input
            type="radio"
            name="canvas-focus-relation"
            checked={focus.relation === "cross-book"}
            onChange={() => onChange({ ...focus, relation: "cross-book" })}
          />
          {t("common:canvas.focusCrossBook")}
        </label>
        {relationTypes.map((relationType) => (
          <label key={relationType}>
            <input
              type="radio"
              name="canvas-focus-relation"
              checked={focus.relation === relationType}
              onChange={() => onChange({ ...focus, relation: relationType })}
            />
            {relationTypeLabel(relationType, t)}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

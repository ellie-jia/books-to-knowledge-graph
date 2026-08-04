import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { KnowledgeEdgeType } from "@bkg/schema";
import { PROVENANCE_KEYS } from "../components/KnowledgeNodeCard.js";
import { Overlay } from "../components/Overlay.js";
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

/** Three independent focus dimensions. Each dialog applies its draft only after confirmation. */
export function CanvasControls({ focus, onChange, books, relationTypes }: CanvasControlsProps) {
  const { t } = useTranslation();
  const [bookDialogOpen, setBookDialogOpen] = useState(false);
  const [draftBookKeys, setDraftBookKeys] = useState<ReadonlySet<string>>(new Set());
  const [contentDialogOpen, setContentDialogOpen] = useState(false);
  const [draftProvenance, setDraftProvenance] = useState<CanvasFocus["provenance"]>(null);
  const [relationDialogOpen, setRelationDialogOpen] = useState(false);
  const [draftRelation, setDraftRelation] = useState<CanvasFocus["relation"]>(null);
  const bookTriggerRef = useRef<HTMLButtonElement>(null);
  const contentTriggerRef = useRef<HTMLButtonElement>(null);
  const relationTriggerRef = useRef<HTMLButtonElement>(null);
  const bookDialogTitleId = useId();
  const bookDialogHintId = useId();
  const contentDialogTitleId = useId();
  const contentDialogHintId = useId();
  const relationDialogTitleId = useId();
  const relationDialogHintId = useId();
  const focusedBookKeys = focus.bookKeys ?? (focus.bookKey === null ? null : [focus.bookKey]);
  const focusedBooks = focusedBookKeys === null
    ? books
    : books.filter((book) => focusedBookKeys.includes(book.bookKey));

  function openBookDialog(): void {
    setDraftBookKeys(new Set(focusedBooks.map((book) => book.bookKey)));
    setBookDialogOpen(true);
  }

  function cancelBookDialog(): void {
    setBookDialogOpen(false);
  }

  function toggleDraftBook(bookKey: string): void {
    setDraftBookKeys((previous) => {
      if (previous.has(bookKey) && previous.size === 1) return previous;
      const next = new Set(previous);
      if (next.has(bookKey)) next.delete(bookKey);
      else next.add(bookKey);
      return next;
    });
  }

  function selectEveryBook(): void {
    setDraftBookKeys(new Set(books.map((book) => book.bookKey)));
  }

  function clearBookSelection(): void {
    setDraftBookKeys(new Set(books[0] ? [books[0].bookKey] : []));
  }

  function confirmBookSelection(): void {
    let selectedInDisplayOrder = books
      .filter((book) => draftBookKeys.has(book.bookKey))
      .map((book) => book.bookKey);
    if (selectedInDisplayOrder.length === 0 && books[0]) {
      selectedInDisplayOrder = [books[0].bookKey];
    }
    const nextBookKeys = selectedInDisplayOrder.length === books.length ? null : selectedInDisplayOrder;
    onChange({ ...focus, bookKey: null, bookKeys: nextBookKeys });
    setBookDialogOpen(false);
  }

  function openContentDialog(): void {
    setDraftProvenance(focus.provenance);
    setContentDialogOpen(true);
  }

  function confirmContentSelection(): void {
    onChange({ ...focus, provenance: draftProvenance });
    setContentDialogOpen(false);
  }

  function openRelationDialog(): void {
    setDraftRelation(focus.relation);
    setRelationDialogOpen(true);
  }

  function confirmRelationSelection(): void {
    onChange({ ...focus, relation: draftRelation });
    setRelationDialogOpen(false);
  }

  const bookFocusSummary = focusedBooks.length === 1
    ? focusedBooks[0]!.title
    : t("common:canvas.focusBookCount", { count: focusedBooks.length });
  const contentFocusSummary = focus.provenance === null
    ? t("common:canvas.focusAll")
    : t(PROVENANCE_KEYS[focus.provenance]);
  const relationFocusSummary = focus.relation === null
    ? t("common:canvas.focusAll")
    : focus.relation === "internal"
      ? t("common:canvas.focusInternal")
      : focus.relation === "cross-book"
        ? t("common:canvas.focusCrossBook")
        : relationTypeLabel(focus.relation, t);

  return (
    <div className="canvas-controls">
      <div className="canvas-focus-control">
        <button
          ref={bookTriggerRef}
          type="button"
          className="canvas-focus-trigger"
          onClick={openBookDialog}
          aria-haspopup="dialog"
        >
          <span className="canvas-focus-prefix">{t("common:canvas.focusBookButtonPrefix")}</span>
          <span className="canvas-focus-summary" title={bookFocusSummary}>{bookFocusSummary}</span>
          <span className="canvas-focus-chevron" aria-hidden="true">›</span>
        </button>
      </div>

      <div className="canvas-focus-control">
        <button
          ref={contentTriggerRef}
          type="button"
          className="canvas-focus-trigger"
          onClick={openContentDialog}
          aria-haspopup="dialog"
        >
          <span className="canvas-focus-prefix">{t("common:canvas.focusContentButtonPrefix")}</span>
          <span className="canvas-focus-summary" title={contentFocusSummary}>{contentFocusSummary}</span>
          <span className="canvas-focus-chevron" aria-hidden="true">›</span>
        </button>
      </div>

      <div className="canvas-focus-control">
        <button
          ref={relationTriggerRef}
          type="button"
          className="canvas-focus-trigger"
          onClick={openRelationDialog}
          aria-haspopup="dialog"
        >
          <span className="canvas-focus-prefix">{t("common:canvas.focusRelationButtonPrefix")}</span>
          <span className="canvas-focus-summary" title={relationFocusSummary}>{relationFocusSummary}</span>
          <span className="canvas-focus-chevron" aria-hidden="true">›</span>
        </button>
      </div>

      <Overlay
        open={bookDialogOpen}
        placement="modal"
        labelledBy={bookDialogTitleId}
        onClose={cancelBookDialog}
        restoreFocusTo={bookTriggerRef.current}
      >
        <div className="book-focus-dialog">
          <div>
            <h2 id={bookDialogTitleId}>{t("common:canvas.focusBookDialogTitle")}</h2>
            <p id={bookDialogHintId}>{t("common:canvas.focusBookDialogHint")}</p>
          </div>
          <div className="book-focus-bulk-actions">
            <button type="button" onClick={selectEveryBook}>
              {t("common:canvas.selectAllBooks")}
            </button>
            <button type="button" onClick={clearBookSelection}>
              {t("common:canvas.clearBookSelection")}
            </button>
          </div>
          <div
            className="book-focus-list"
            role="group"
            aria-labelledby={bookDialogTitleId}
            aria-describedby={bookDialogHintId}
          >
            {books.map((book) => (
              <label
                key={book.bookKey}
                className={`book-focus-option canvas-controls-book--${book.colorToken}`}
              >
                <input
                  type="checkbox"
                  checked={draftBookKeys.has(book.bookKey)}
                  onChange={() => toggleDraftBook(book.bookKey)}
                />
                <span className="book-focus-index">{book.displayIndex}</span>
                <span>{book.title}</span>
              </label>
            ))}
          </div>
          <div className="book-focus-dialog-actions">
            <button type="button" onClick={cancelBookDialog}>
              {t("common:canvas.cancelBookSelection")}
            </button>
            <button type="button" className="book-focus-confirm" onClick={confirmBookSelection}>
              {t("common:canvas.confirmBookSelection")}
            </button>
          </div>
        </div>
      </Overlay>

      <Overlay
        open={contentDialogOpen}
        placement="modal"
        labelledBy={contentDialogTitleId}
        onClose={() => setContentDialogOpen(false)}
        restoreFocusTo={contentTriggerRef.current}
      >
        <div className="focus-choice-dialog">
          <div>
            <h2 id={contentDialogTitleId}>{t("common:canvas.focusContentDialogTitle")}</h2>
            <p id={contentDialogHintId}>{t("common:canvas.focusChoiceDialogHint")}</p>
          </div>
          <div
            className="focus-choice-list"
            role="radiogroup"
            aria-labelledby={contentDialogTitleId}
            aria-describedby={contentDialogHintId}
          >
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-content-draft"
                checked={draftProvenance === null}
                onChange={() => setDraftProvenance(null)}
              />
              <span>{t("common:canvas.focusAll")}</span>
            </label>
            {PROVENANCE_OPTIONS.map((provenance) => (
              <label key={provenance} className="focus-choice-option">
                <input
                  type="radio"
                  name="canvas-focus-content-draft"
                  checked={draftProvenance === provenance}
                  onChange={() => setDraftProvenance(provenance)}
                />
                <span>{t(PROVENANCE_KEYS[provenance])}</span>
              </label>
            ))}
          </div>
          <div className="book-focus-dialog-actions">
            <button type="button" onClick={() => setContentDialogOpen(false)}>
              {t("common:canvas.cancelFocusSelection")}
            </button>
            <button type="button" className="book-focus-confirm" onClick={confirmContentSelection}>
              {t("common:canvas.confirmFocusSelection")}
            </button>
          </div>
        </div>
      </Overlay>

      <Overlay
        open={relationDialogOpen}
        placement="modal"
        labelledBy={relationDialogTitleId}
        onClose={() => setRelationDialogOpen(false)}
        restoreFocusTo={relationTriggerRef.current}
      >
        <div className="focus-choice-dialog">
          <div>
            <h2 id={relationDialogTitleId}>{t("common:canvas.focusRelationDialogTitle")}</h2>
            <p id={relationDialogHintId}>{t("common:canvas.focusChoiceDialogHint")}</p>
          </div>
          <div
            className="focus-choice-list"
            role="radiogroup"
            aria-labelledby={relationDialogTitleId}
            aria-describedby={relationDialogHintId}
          >
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation-draft"
                checked={draftRelation === null}
                onChange={() => setDraftRelation(null)}
              />
              <span>{t("common:canvas.focusAll")}</span>
            </label>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation-draft"
                checked={draftRelation === "internal"}
                onChange={() => setDraftRelation("internal")}
              />
              <span>{t("common:canvas.focusInternal")}</span>
            </label>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation-draft"
                checked={draftRelation === "cross-book"}
                onChange={() => setDraftRelation("cross-book")}
              />
              <span>{t("common:canvas.focusCrossBook")}</span>
            </label>
            {relationTypes.map((relationType) => (
              <label key={relationType} className="focus-choice-option">
                <input
                  type="radio"
                  name="canvas-focus-relation-draft"
                  checked={draftRelation === relationType}
                  onChange={() => setDraftRelation(relationType)}
                />
                <span>{relationTypeLabel(relationType, t)}</span>
              </label>
            ))}
          </div>
          <div className="book-focus-dialog-actions">
            <button type="button" onClick={() => setRelationDialogOpen(false)}>
              {t("common:canvas.cancelFocusSelection")}
            </button>
            <button type="button" className="book-focus-confirm" onClick={confirmRelationSelection}>
              {t("common:canvas.confirmFocusSelection")}
            </button>
          </div>
        </div>
      </Overlay>
    </div>
  );
}

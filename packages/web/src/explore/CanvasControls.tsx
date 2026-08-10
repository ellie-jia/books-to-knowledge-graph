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

/**
 * 三个独立的聚焦维度，每次勾选/单选都直接生效（Phase 3a）：书籍维度是勾选集合，对话框在
 * 用户关闭前保持打开，方便连续勾选多本；立场来源/关系维度是单选，选中即应用并自动关闭——
 * 单选之后没有更多可调的了，不需要用户再点一次关闭。取消 draft 状态是因为 focus-model.ts
 * 里的过滤是纯内存计算（不会触发版式引擎），实时预览没有性能代价。
 */
export function CanvasControls({ focus, onChange, books, relationTypes }: CanvasControlsProps) {
  const { t } = useTranslation();
  const [bookDialogOpen, setBookDialogOpen] = useState(false);
  const [contentDialogOpen, setContentDialogOpen] = useState(false);
  const [relationDialogOpen, setRelationDialogOpen] = useState(false);
  const bookTriggerRef = useRef<HTMLButtonElement>(null);
  const contentTriggerRef = useRef<HTMLButtonElement>(null);
  const relationTriggerRef = useRef<HTMLButtonElement>(null);
  const bookDialogTitleId = useId();
  const bookDialogHintId = useId();
  const contentDialogTitleId = useId();
  const relationDialogTitleId = useId();
  const focusedBookKeys = focus.bookKeys ?? (focus.bookKey === null ? null : [focus.bookKey]);
  const focusedBooks = focusedBookKeys === null
    ? books
    : books.filter((book) => focusedBookKeys.includes(book.bookKey));

  function applyBookKeys(nextKeys: readonly string[]): void {
    const orderedNext = books.map((book) => book.bookKey).filter((key) => nextKeys.includes(key));
    const safeNext = orderedNext.length > 0 ? orderedNext : books.slice(0, 1).map((book) => book.bookKey);
    onChange({ ...focus, bookKey: null, bookKeys: safeNext.length === books.length ? null : safeNext });
  }

  function toggleBook(bookKey: string): void {
    const current = focusedBookKeys ?? books.map((book) => book.bookKey);
    if (current.includes(bookKey) && current.length === 1) return;
    applyBookKeys(current.includes(bookKey) ? current.filter((key) => key !== bookKey) : [...current, bookKey]);
  }

  function selectEveryBook(): void {
    onChange({ ...focus, bookKey: null, bookKeys: null });
  }

  function clearBookSelection(): void {
    applyBookKeys(books[0] ? [books[0].bookKey] : []);
  }

  function selectProvenance(provenance: CanvasFocus["provenance"]): void {
    onChange({ ...focus, provenance });
    setContentDialogOpen(false);
  }

  function selectRelation(relation: CanvasFocus["relation"]): void {
    onChange({ ...focus, relation });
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
          onClick={() => setBookDialogOpen(true)}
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
          onClick={() => setContentDialogOpen(true)}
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
          onClick={() => setRelationDialogOpen(true)}
          aria-haspopup="dialog"
        >
          <span className="canvas-focus-prefix">{t("common:canvas.focusRelationButtonPrefix")}</span>
          <span className="canvas-focus-summary" title={relationFocusSummary}>{relationFocusSummary}</span>
          <span className="canvas-focus-chevron" aria-hidden="true">›</span>
        </button>
      </div>

      <Overlay
        open={bookDialogOpen}
        placement="popover"
        labelledBy={bookDialogTitleId}
        onClose={() => setBookDialogOpen(false)}
        restoreFocusTo={bookTriggerRef.current}
        anchorTo={bookTriggerRef.current}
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
                  checked={focusedBookKeys === null || focusedBookKeys.includes(book.bookKey)}
                  onChange={() => toggleBook(book.bookKey)}
                />
                <span className="book-focus-index">{book.displayIndex}</span>
                <span>{book.title}</span>
              </label>
            ))}
          </div>
        </div>
      </Overlay>

      <Overlay
        open={contentDialogOpen}
        placement="popover"
        labelledBy={contentDialogTitleId}
        onClose={() => setContentDialogOpen(false)}
        restoreFocusTo={contentTriggerRef.current}
        anchorTo={contentTriggerRef.current}
      >
        <div className="focus-choice-dialog">
          <h2 id={contentDialogTitleId}>{t("common:canvas.focusContentDialogTitle")}</h2>
          <div className="focus-choice-list" role="radiogroup" aria-labelledby={contentDialogTitleId}>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-content"
                checked={focus.provenance === null}
                onChange={() => selectProvenance(null)}
              />
              <span>{t("common:canvas.focusAll")}</span>
            </label>
            {PROVENANCE_OPTIONS.map((provenance) => (
              <label key={provenance} className="focus-choice-option">
                <input
                  type="radio"
                  name="canvas-focus-content"
                  checked={focus.provenance === provenance}
                  onChange={() => selectProvenance(provenance)}
                />
                <span>{t(PROVENANCE_KEYS[provenance])}</span>
              </label>
            ))}
          </div>
        </div>
      </Overlay>

      <Overlay
        open={relationDialogOpen}
        placement="popover"
        labelledBy={relationDialogTitleId}
        onClose={() => setRelationDialogOpen(false)}
        restoreFocusTo={relationTriggerRef.current}
        anchorTo={relationTriggerRef.current}
      >
        <div className="focus-choice-dialog">
          <h2 id={relationDialogTitleId}>{t("common:canvas.focusRelationDialogTitle")}</h2>
          <div className="focus-choice-list" role="radiogroup" aria-labelledby={relationDialogTitleId}>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation"
                checked={focus.relation === null}
                onChange={() => selectRelation(null)}
              />
              <span>{t("common:canvas.focusAll")}</span>
            </label>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation"
                checked={focus.relation === "internal"}
                onChange={() => selectRelation("internal")}
              />
              <span>{t("common:canvas.focusInternal")}</span>
            </label>
            <label className="focus-choice-option">
              <input
                type="radio"
                name="canvas-focus-relation"
                checked={focus.relation === "cross-book"}
                onChange={() => selectRelation("cross-book")}
              />
              <span>{t("common:canvas.focusCrossBook")}</span>
            </label>
            {relationTypes.map((relationType) => (
              <label key={relationType} className="focus-choice-option">
                <input
                  type="radio"
                  name="canvas-focus-relation"
                  checked={focus.relation === relationType}
                  onChange={() => selectRelation(relationType)}
                />
                <span>{relationTypeLabel(relationType, t)}</span>
              </label>
            ))}
          </div>
        </div>
      </Overlay>
    </div>
  );
}

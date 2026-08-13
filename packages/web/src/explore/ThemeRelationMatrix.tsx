import type { KnowledgeEdge } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { PanoramaMatrix, PanoramaRelationCell } from "./knowledge-panorama-model.js";

export function ThemeRelationMatrix({
  matrix,
  edges,
  onSelectTheme,
  onSelectCell,
}: {
  readonly matrix: PanoramaMatrix;
  readonly edges: readonly KnowledgeEdge[];
  readonly onSelectTheme: (themeId: string) => void;
  readonly onSelectCell: (cell: PanoramaRelationCell) => void;
}) {
  const { t } = useTranslation();
  const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
  const cellByKey = new Map(matrix.cells.map((cell) => [`${cell.rowThemeId}|${cell.columnThemeId}`, cell]));
  const relatedRowThemeIds = new Set(matrix.cells.filter((cell) => cell.edgeIds.length > 0).map((cell) => cell.rowThemeId));
  const relatedColumnThemeIds = new Set(matrix.cells.filter((cell) => cell.edgeIds.length > 0).map((cell) => cell.columnThemeId));
  const isolatedRows = matrix.rowThemes.filter((theme) => !relatedRowThemeIds.has(theme.id)).length;
  const isolatedColumns = matrix.columnThemes.filter((theme) => !relatedColumnThemeIds.has(theme.id)).length;
  const relationCellCount = matrix.cells.filter((cell) => cell.edgeIds.length > 0).length;
  return (
    <section className="panorama-matrix-section" aria-labelledby="panorama-matrix-heading" data-testid="theme-relation-matrix">
      <div className="panorama-section-heading">
        <h2 id="panorama-matrix-heading">{t("common:panorama.matrixTitle", { rowBook: matrix.rowBook.title, columnBook: matrix.columnBook.title })}</h2>
        <span className="panorama-matrix-note">{t("common:panorama.matrixDimensions", { rows: matrix.rowThemes.length, columns: matrix.columnThemes.length, count: relationCellCount })}</span>
      </div>
      <p className="panorama-matrix-lede">{t("common:panorama.matrixDescription")}</p>
      <div className="panorama-matrix-scroll" role="region" aria-label={t("common:panorama.matrixAriaLabel")} tabIndex={0}>
        <table className="panorama-matrix">
          <thead>
            <tr>
              <th className="panorama-matrix-corner" scope="col"><span className="visually-hidden">{t("common:panorama.matrixCornerLabel")}</span></th>
              {matrix.columnThemes.map((theme) => <th scope="col" key={theme.id}><button type="button" onClick={() => onSelectTheme(theme.id)}><span>{theme.title}</span><small>{t("common:panorama.matrixNodeCount", { count: theme.nodeIds.length })}</small></button></th>)}
            </tr>
          </thead>
          <tbody>
            {matrix.rowThemes.map((rowTheme) => (
              <tr className={relatedRowThemeIds.has(rowTheme.id) ? undefined : "panorama-matrix-row-empty"} key={rowTheme.id}>
                <th scope="row"><button type="button" onClick={() => onSelectTheme(rowTheme.id)}><span>{rowTheme.title}</span><small>{t("common:panorama.matrixNodeCount", { count: rowTheme.nodeIds.length })}</small></button></th>
                {matrix.columnThemes.map((columnTheme) => {
                  const cell = cellByKey.get(`${rowTheme.id}|${columnTheme.id}`)!;
                  const labels = cell.relationTypes.map((type) => relationTypeLabel(type, t)).join("、");
                  const explanation = cell.edgeIds.map((edgeId) => edgeById.get(edgeId)?.explanation).filter(Boolean).join(" ");
                  return <td key={columnTheme.id}>{cell.edgeIds.length > 0 ? (
                    <button type="button" className="panorama-matrix-cell" aria-label={`${rowTheme.title} × ${columnTheme.title}：${labels}`} onClick={() => onSelectCell(cell)} title={explanation}>
                      {cell.relationTypes.map((type) => <span className={`panorama-relation-tag panorama-relation-tag--${type}`} key={type}>{relationTypeLabel(type, t)}</span>)}
                    </button>
                  ) : <span className="panorama-matrix-empty" aria-label={`${rowTheme.title} × ${columnTheme.title}：${t("common:panorama.emptyCell")}`}></span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panorama-matrix-caption"><b>{t("common:panorama.figureLabel")}</b>{t("common:panorama.matrixCaption")}</p>
      {isolatedRows || isolatedColumns ? <p className="panorama-matrix-isolated" data-testid="panorama-matrix-isolated">{t("common:panorama.isolatedThemes", { rows: isolatedRows, columns: isolatedColumns })}</p> : null}
    </section>
  );
}

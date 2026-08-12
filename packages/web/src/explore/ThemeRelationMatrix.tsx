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
  return (
    <section className="panorama-matrix-section" aria-labelledby="panorama-matrix-heading" data-testid="theme-relation-matrix">
      <div className="panorama-section-heading">
        <div>
          <p className="panorama-kicker">{matrix.rowBook.title} × {matrix.columnBook.title}</p>
          <h2 id="panorama-matrix-heading">{t("common:panorama.matrixHeading")}</h2>
        </div>
        <span className="panorama-matrix-note">{t("common:panorama.relationCellCount", { count: matrix.cells.filter((cell) => cell.edgeIds.length > 0).length })}</span>
      </div>
      <div className="panorama-matrix-scroll" role="region" aria-label={t("common:panorama.matrixAriaLabel")} tabIndex={0}>
        <table className="panorama-matrix">
          <thead>
            <tr>
              <th scope="col">{t("common:panorama.matrixCornerLabel")}</th>
              {matrix.columnThemes.map((theme) => <th scope="col" key={theme.id}><button type="button" onClick={() => onSelectTheme(theme.id)}>{theme.title}</button></th>)}
            </tr>
          </thead>
          <tbody>
            {matrix.rowThemes.map((rowTheme) => (
              <tr key={rowTheme.id}>
                <th scope="row"><button type="button" onClick={() => onSelectTheme(rowTheme.id)}>{rowTheme.title}</button></th>
                {matrix.columnThemes.map((columnTheme) => {
                  const cell = cellByKey.get(`${rowTheme.id}|${columnTheme.id}`)!;
                  const labels = cell.relationTypes.map((type) => relationTypeLabel(type, t)).join("、");
                  const explanation = cell.edgeIds.map((edgeId) => edgeById.get(edgeId)?.explanation).filter(Boolean).join(" ");
                  return (
                    <td key={columnTheme.id}>
                      <button
                        type="button"
                        className={`panorama-matrix-cell ${cell.edgeIds.length === 0 ? "is-empty" : ""}`}
                        disabled={cell.edgeIds.length === 0}
                        aria-label={`${rowTheme.title} × ${columnTheme.title}${labels ? `：${labels}` : `：${t("common:panorama.emptyCell")}`}`}
                        onClick={() => onSelectCell(cell)}
                        title={explanation}
                      >
                        {cell.edgeIds.length > 0 ? <><strong>{cell.edgeIds.length}</strong><span>{labels}</span></> : <span>—</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

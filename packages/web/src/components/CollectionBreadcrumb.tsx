import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { CollectionBreadcrumbItem } from "./collection-breadcrumb-model.js";

export function CollectionBreadcrumb({ items }: { readonly items: readonly CollectionBreadcrumbItem[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  return (
    <div className="collection-trail">
      <div className="collection-trail-inner">
        <nav className="collection-breadcrumb" aria-label={t("navigation:breadcrumb")}>
          {items.map((item, index) => (
            <Fragment key={`${item.to ?? "current"}:${item.label}`}>
              {index > 0 ? <span className="sep" aria-hidden="true">›</span> : null}
              {item.to === null
                ? <span className="here" aria-current="page">{item.label}</span>
                : <Link to={item.to}>{item.label}</Link>}
            </Fragment>
          ))}
        </nav>
      </div>
    </div>
  );
}

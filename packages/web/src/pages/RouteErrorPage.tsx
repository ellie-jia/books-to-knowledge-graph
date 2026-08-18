import { useTranslation } from "react-i18next";
import { Link, isRouteErrorResponse, useRouteError } from "react-router-dom";
import { PageStatus } from "../components/PageStatus.js";

/**
 * Handles both a genuine 404 (unmatched route, or a loader that threw a 404 Response for an
 * invalid route key) and any other data-load failure. Never renders the raw error message —
 * a Zod schema error or a local file path must not reach the page.
 */
export function RouteErrorPage() {
  const { t } = useTranslation();
  const error = useRouteError();
  // Direct render (the catch-all "*" route, not an error boundary) has no error at all — React
  // Router may expose that as either undefined or null. Both are still a "this page doesn't
  // exist" situation, not a data-load failure.
  const isNotFound = error == null || (isRouteErrorResponse(error) && error.status === 404);

  const backLink = (
    <Link to="/collections">{t("common:routeError.backToCollections")}</Link>
  );

  if (isNotFound) {
    return (
      <PageStatus
        variant="error"
        headingLevel={1}
        title={t("common:routeError.notFoundTitle")}
        description={t("common:routeError.notFoundDescription")}
        action={backLink}
      />
    );
  }

  return (
    <PageStatus
      variant="error"
      headingLevel={1}
      title={t("common:routeError.loadFailedTitle")}
      description={t("common:routeError.loadFailedDescription")}
      action={backLink}
    />
  );
}

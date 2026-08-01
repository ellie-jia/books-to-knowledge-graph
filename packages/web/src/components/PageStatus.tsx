import type { ReactNode } from "react";

export type PageStatusVariant = "empty" | "error";

/** Shared empty/error presentation. Loading has its own aria-live region in AppShell, not this component. */
export function PageStatus({
  variant,
  title,
  description,
  action,
}: {
  variant: PageStatusVariant;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className={`page-status page-status--${variant}`} role={variant === "error" ? "alert" : undefined}>
      <p className="page-status-title">{title}</p>
      {description ? <p className="page-status-description">{description}</p> : null}
      {action ? <div className="page-status-action">{action}</div> : null}
    </div>
  );
}

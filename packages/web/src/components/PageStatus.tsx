import type { ReactNode } from "react";

export type PageStatusVariant = "empty" | "error";

/** Shared empty/error presentation. Loading has its own aria-live region in AppShell, not this component. */
export function PageStatus({
  variant,
  title,
  description,
  action,
  headingLevel,
}: {
  variant: PageStatusVariant;
  title: string;
  description?: string;
  action?: ReactNode;
  /**
   * 默认渲染成 <p>：多数调用点是页面内部的局部状态，页面本身已经有 h1，再插一个标题
   * 会打乱层级。只有把整页替换掉的状态（RouteErrorPage）才该带标题——否则那一页
   * 一个 h1..h6 都没有，靠标题导航的用户什么也找不到。
   */
  headingLevel?: 1 | 2;
}) {
  const Title = headingLevel === 1 ? "h1" : headingLevel === 2 ? "h2" : "p";

  return (
    <div className={`page-status page-status--${variant}`} role={variant === "error" ? "alert" : undefined}>
      <Title className="page-status-title">{title}</Title>
      {description ? <p className="page-status-description">{description}</p> : null}
      {action ? <div className="page-status-action">{action}</div> : null}
    </div>
  );
}

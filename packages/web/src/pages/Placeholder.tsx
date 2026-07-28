/**
 * 纯路由占位容器，不输出临时用户文案。
 * Task 24 初始化 i18n 后，后续真实页面的第一条可见文案就必须走 t()。
 */
export function Placeholder({ testId }: { testId: string }) {
  return <main data-testid={testId} />;
}

import "@testing-library/jest-dom/vitest";
import type { AxeResults } from "axe-core";
import * as vitestAxeMatchers from "vitest-axe/matchers";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";
import { LOCALE_STORAGE_KEY } from "./i18n/locale-preference.js";

// jsdom 默认把 navigator.languages 设为 ["en-US","en"]，这恰好命中受支持 locale 列表，
// 会让 i18n/index.ts 的 resolveInitialLocale() 在测试环境里把默认语言从历史上一直是的
// zh-CN 悄悄换成英文，导致大量硬编码中文文案的既有测试假失败。钉死成不受支持的值，
// 让测试默认语言保持 zh-CN；需要验证 locale 解析/切换本身的测试自行 stub 这两者。
// 部分测试文件用 `@vitest-environment node`（例如 vite-static-roots.test.ts），此时
// 没有 window，这段必须整体跳过。
if (typeof window !== "undefined") {
  // Node 25+ exposes an experimental global `localStorage` accessor which Vitest preserves over
  // jsdom's implementation, but it returns undefined without --localstorage-file. Obtain a real
  // same-origin jsdom Storage wrapper from a temporary child realm, then restore the primary
  // realm's Storage prototype so spies and instanceof checks keep their normal behavior.
  const storageFrame = document.createElement("iframe");
  document.body.append(storageFrame);
  const jsdomLocalStorage = storageFrame.contentWindow!.localStorage;
  Object.setPrototypeOf(jsdomLocalStorage, Storage.prototype);
  storageFrame.remove();
  Object.defineProperty(window, "localStorage", {
    value: jsdomLocalStorage,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(window.navigator, "languages", { value: ["und"], configurable: true });
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
}

/**
 * vitest-axe@0.1.0 的 dist/matchers.d.ts 把 toHaveNoViolations 错误标注成了
 * type-only 导出（dist/matchers.js 里的运行时实现其实是个真正的函数），具名 import
 * 在 verbatimModuleSyntax 下会被拒绝，这里用命名空间导入 + 局部类型断言取运行时值。
 * 同时 vitest-axe 自带的 "vitest-axe/extend-expect" 运行时是空文件（另一个上游打包
 * 问题），所以改为在这里手动 expect.extend；对应的 `.toHaveNoViolations()` 类型
 * 通过 a11y.test.tsx 调用处的局部断言获得，没有走全局 `declare module` 扩展——
 * 在本仓库的 tsconfig（bundler 解析 + verbatimModuleSyntax）下，`declare module
 * "vitest"` / `"@vitest/expect"` 会整体顶掉这两个包真正的类型导出，而不是与之合并
 * （经验证会导致 describe/expect/it 全部"找不到导出"），全局扩展的风险比局部断言更大。
 */
type ToHaveNoViolations = (results: AxeResults) => { pass: boolean; message: () => string };
const { toHaveNoViolations } = vitestAxeMatchers as unknown as {
  toHaveNoViolations: ToHaveNoViolations;
};
expect.extend({ toHaveNoViolations });

// vitest.workspace.ts 没有开启 test.globals，React Testing Library 侦测不到全局
// afterEach，不会自动在每个测试后卸载已渲染的组件；不显式清理会导致同一 testId
// 在下一个测试里被判定为“找到多个元素”。
afterEach(cleanup);

// jsdom 未实现 scrollIntoView（不像 fetch/matchMedia，这里没有随测试变化的行为需要单独
// mock），source 定位效果会在真实浏览器之外的每个测试里无条件抛出 TypeError，把整棵树
// 送进 RenderErrorBoundary。全局挂一个空实现即可，不放在具体测试文件里重复。
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

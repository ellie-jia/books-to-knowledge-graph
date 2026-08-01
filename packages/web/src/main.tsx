import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { i18nReady } from "./i18n/index.js";
import { routes } from "./routes.js";
import "./styles.css";

// 不用顶层 await：Vite 默认构建 target（覆盖旧版浏览器）不支持它，
// `vite build` 会直接失败。改成异步 bootstrap，行为不变——渲染前仍然等待
// i18n 初始化完成。
async function bootstrap() {
  await i18nReady;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <RouterProvider router={createBrowserRouter(routes)} />
    </StrictMode>,
  );
}

void bootstrap();

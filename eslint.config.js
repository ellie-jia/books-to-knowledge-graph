import js from "@eslint/js";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // 下划线前缀是仓库里既有的“刻意不使用”约定（例如解构丢弃字段、迭代变量占位），
    // 而非默认规则识别的写法，需要显式放行，否则会拦下 Task 4/9/10/12 里已经写好的代码。
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["packages/web/src/**/*.tsx"],
    plugins: { i18next },
    rules: { "i18next/no-literal-string": ["error", { markupOnly: true }] },
  },
  {
    // 测试不是用户可见文案，夹具字符串不该被迫走 t()
    files: ["packages/web/src/**/*.test.tsx"],
    rules: { "i18next/no-literal-string": "off" },
  },
  {
    // display 只用于渲染，禁止定位与迁移代码导入。见规格 §7.3。
    files: ["packages/compiler/src/{load-fixture,ids,fingerprint}.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["**/source-display*"], message: "定位与迁移代码不得访问 display 字段" }] },
      ],
    },
  },
  {
    // §6.4：V1 浏览器 bundle 不包含 ELK，也不在客户端重新计算知识布局。elkjs 只是
    // packages/compiler 的依赖；这条规则与 layout.test.ts 的 package.json 断言互为补充——
    // 后者防不住 workspace hoisting 让 Web 源码仍能 import 到一个未声明的依赖。
    files: ["packages/web/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["elkjs", "elkjs/*"], message: "浏览器 bundle 不得包含 ELK（§6.4）" }] },
      ],
    },
  },
  {
    // "dist/**" 按 ESLint glob 语义只匹配仓库根的 dist/，不会匹配
    // packages/*/dist/（tsc -b 的编译输出）；这里显式用 "**/dist/**" 覆盖任意深度。
    ignores: ["**/dist/**", "local-sources/**", "compiled/**", ".work/**", ".worktrees/**", "**/node_modules/**"],
  },
);

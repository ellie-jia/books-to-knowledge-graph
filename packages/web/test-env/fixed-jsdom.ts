// 必须在模块顶层（第一次 import 时）捕获，此时任何 jsdom populateGlobal 都还没有运行，
// globalThis.AbortController/AbortSignal 仍是 Node 原生（undici）实现。
const NativeAbortController = globalThis.AbortController;
const NativeAbortSignal = globalThis.AbortSignal;

import { builtinEnvironments, type Environment } from "vitest/environments";

/**
 * jsdom 自带的 AbortController/AbortSignal 实现（供其内部 XHR/资源加载使用）与 Node
 * 原生 fetch/Request 内部的 instanceof 校验不兼容：react-router-dom v7 的数据路由器
 * 在任何导航（含 index redirect）时都会内部构造 Request 并传入由该 signal，
 * 于是抛出 "RequestInit: Expected signal to be an instance of AbortSignal"，
 * 且该异常发生在初始导航路径上，会导致路由跳转本身失败（不是可忽略的旁路噪音）。
 * 这里在 jsdom 完成自己的 populateGlobal 之后，把这两个类换回 Node 原生实现。
 */
const fixedJsdom: Environment = {
  name: "fixed-jsdom",
  transformMode: "web",
  async setup(global, options) {
    const result = await builtinEnvironments.jsdom.setup(global, options);
    global.AbortController = NativeAbortController;
    global.AbortSignal = NativeAbortSignal;
    return result;
  },
};

export default fixedJsdom;

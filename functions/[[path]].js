// Cloudflare Pages Functions 统一入口：所有未命中 public/ 静态文件的请求都到这里。
// 静态文件（/index.html、/view.html、/style.css、/app.js、/view.js）由 Pages 优先 serving，不走本文件。
// 动态路由与接口逻辑在 ./_core.js 的 处理请求(request, env) 里，KV/R2 从 context.env 取。
import { 处理请求 } from './_core.js';

export async function onRequest(context) {
  return 处理请求(context.request, context.env);
}

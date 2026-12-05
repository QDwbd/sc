// Cloudflare Pages Functions 统一入口。
// 注意：Pages 里 catch-all 的 [[path]] 会优先于静态文件执行，
// 所以带后缀的静态资源（/index.html、/style.css、/app.js 等）必须显式放行，
// 调用 context.next() 交给 Pages 去 serving public/ 里的文件，否则首页会 400。
// 动态路由与接口逻辑在 ./_core.js 的 处理请求(request, env) 里，KV/R2 从 context.env 取。
import { 处理请求 } from './_core.js';

const 静态资源后缀 = /\.(html|css|js|mjs|png|jpg|jpeg|gif|svg|ico|webp|txt|json|map|woff|woff2|ttf)$/i;

export async function onRequest(context) {
  const 路径 = new URL(context.request.url).pathname;
  // 首页 / 直接放行给 Pages  serving public/index.html；
  // 不能在这里 302 到 /index.html，Pages 的 clean URL 会把 /index.html 308 回 /，造成循环。
  // 但 POST / 是创建接口，必须走后端，不能放行。
  if (路径 === '/' && (context.request.method === 'GET' || context.request.method === 'HEAD')) return context.next();
  if (静态资源后缀.test(路径)) return context.next();
  return 处理请求(context.request, context.env);
}

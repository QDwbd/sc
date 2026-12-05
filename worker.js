// AiMiの上传 —— Cloudflare Worker 入口（单文件：前端静态文件嵌在本文件里，不依赖 [assets]）
// 存储：内容存 Telegram，KV（绑定名 PB）只存元数据；配置从 env 取，代码里不写死 token / chat id。

// ---------- 常量 ----------
const 纯文本类型 = 'text/plain;charset=UTF-8';
const 原文沙箱策略 = 'sandbox allow-scripts allow-forms allow-popups allow-modals';
// 禁用的 mime：m3u 播放列表类型
const 禁用原文类型 = ['audio/x-mpegurl', 'application/vnd.apple.mpegurl', 'application/x-mpegurl'];
const 跳转内容上限 = 2000; // /u/ 跳转的内容最长字节数
const 高亮语言正则 = /^[\w+#.-]{1,64}$/;
const 高亮语言别名 = { js: 'javascript', ts: 'typescript', md: 'markdown', sh: 'bash', txt: 'plaintext', text: 'plaintext', py: 'python', rs: 'rust' };
const 常用高亮语言 = ['markdown', 'javascript', 'typescript', 'python', 'rust', 'go', 'java', 'c', 'cpp', 'json', 'html', 'css', 'sql', 'bash', 'shell', 'yaml', 'xml', 'plaintext'];
// 扩展名 -> mime；html/xml 等文档类型先取到，再由 清洗mime 统一改成纯文本
const 扩展名类型表 = {
  json: 'application/json', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  js: 'text/javascript', mjs: 'text/javascript', ts: 'video/mp2t', css: 'text/css',
  html: 'text/html', htm: 'text/html', xml: 'text/xml', svg: 'image/svg+xml', xsl: 'text/xsl',
  csv: 'text/csv', log: 'text/plain', yaml: 'text/yaml', yml: 'text/yaml',
  py: 'text/x-python', rs: 'text/plain', go: 'text/plain', java: 'text/plain', c: 'text/plain', h: 'text/plain', cpp: 'text/plain',
  sh: 'text/x-shellscript', bash: 'text/x-shellscript', sql: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/vnd.microsoft.icon',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', wasm: 'application/wasm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  m3u: 'audio/x-mpegurl', m3u8: 'application/vnd.apple.mpegurl',
  rss: 'application/rss+xml', atom: 'application/atom+xml', xhtml: 'application/xhtml+xml',
};
const 扩展名语言表 = {
  js: 'javascript', mjs: 'javascript', ts: 'typescript', py: 'python', rs: 'rust', md: 'markdown',
  markdown: 'markdown', json: 'json', html: 'html', htm: 'html', css: 'css', go: 'go', java: 'java',
  sql: 'sql', sh: 'bash', bash: 'bash', yaml: 'yaml', yml: 'yaml', xml: 'xml', c: 'c', cpp: 'cpp', txt: 'plaintext',
};

const 过期选项 = [
  { 秒数: 600, 名称: '10 分钟' },
  { 秒数: 3600, 名称: '1 小时' },
  { 秒数: 86400, 名称: '1 天' },
  { 秒数: 604800, 名称: '7 天' },
  { 秒数: 2592000, 名称: '30 天' },
  { 秒数: 7776000, 名称: '90 天' },
];
const 默认过期秒数 = 604800; // 7 天
const 文本存入键值上限 = 1024 * 1024; // 1MB
const 单次上传上限 = 10 * 1024 * 1024; // 10MB
const 自动短链长度 = 6;
const 自定义短链规则 = /^[A-Za-z0-9_-]{4,32}$/;
const 短链字符表 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const 管理密钥字符表 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

// ---------- mime 小工具 ----------
// 取 mime 的 type/subtype 本体（去掉参数、小写），格式不对返回 null
function mime本体(类型) {
  const 本体 = String(类型 || '').split(';', 1)[0].trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(本体) ? 本体 : null;
}
// 浏览器会当作网页渲染、能带脚本的类型
function 是否文档类型(本体) {
  return 本体 === 'text/html' || 本体 === 'text/xml' || 本体 === 'application/xml' || 本体 === 'text/xsl' || 本体.endsWith('+xml');
}
// 浏览器自己显示、不带脚本的纯媒体；+xml 的不算（SVG 是披着图片的文档）
function 是否纯媒体(本体) {
  if (!本体 || 本体.endsWith('+xml')) return false;
  return /^(image|audio|video|font)\//.test(本体) || 本体 === 'application/pdf';
}
// 清洗 mime：格式不对、是文档类型（SVG 除外）、在禁用列表里、含非 ASCII，一律改成纯文本
function 清洗mime(类型) {
  const 修剪 = String(类型 || '').trim();
  const 本体 = mime本体(修剪);
  if (本体 === null || (是否文档类型(本体) && 本体 !== 'image/svg+xml') || 禁用原文类型.includes(本体) || /[^\x20-\x7e]/.test(修剪)) {
    return 纯文本类型;
  }
  return 修剪;
}

// 文本类补 charset=UTF-8，否则浏览器猜编码会把中文显示成乱码；只给文本类型补，二进制不加。
function 补文本编码(类型) {
  const 本体 = mime本体(类型) || '';
  if (/charset\s*=/i.test(类型)) return 类型;
  if (本体.startsWith('text/') || 本体 === 'application/json' || 本体.endsWith('+json')) return 类型 + ';charset=UTF-8';
  return 类型;
}

function 解析高亮语言(输入) {
  if (!输入) return '';
  let 值 = String(输入).trim().toLowerCase();
  if (高亮语言别名[值]) 值 = 高亮语言别名[值];
  return 高亮语言正则.test(值) ? 值 : '';
}

function 扩展名对应类型(扩展名) {
  if (!扩展名) return '';
  return 扩展名类型表[String(扩展名).trim().toLowerCase().replace(/^\./, '')] || '';
}

function 扩展名推断语言(扩展名) {
  if (!扩展名) return '';
  return 扩展名语言表[String(扩展名).trim().toLowerCase().replace(/^\./, '')] || '';
}

// ---------- 路径解析 ----------
// /<role>/<name>[.<ext>][/<filename>][:<管理密码>]，role 是单字母 + /
// d=显示页、a=文章、m=元数据、u=跳转，无 role=原文；其它单字母 role 也按原文处理
function 解析路径(路径名) {
  let 路径 = String(路径名 || '');
  if (路径.startsWith('/')) 路径 = 路径.slice(1);
  let 角色, 扩展名, 文件名, 管理密码, 短链部分;
  if (路径.length >= 2 && 路径[1] === '/') {
    角色 = 路径[0];
    路径 = 路径.slice(2);
  }
  const 文件名起点 = 路径.lastIndexOf('/');
  if (文件名起点 >= 0) {
    try { 文件名 = decodeURIComponent(路径.slice(文件名起点 + 1)); } catch { 文件名 = 路径.slice(文件名起点 + 1); }
    路径 = 路径.slice(0, 文件名起点);
  }
  if (文件名) {
    const 点 = 文件名.indexOf('.');
    if (点 >= 0) 扩展名 = 文件名.slice(点);
  } else {
    const 点 = 路径.indexOf('.');
    if (点 >= 0) {
      扩展名 = 路径.slice(点);
      路径 = 路径.slice(0, 点);
    }
  }
  const 冒号 = 路径.indexOf(':');
  if (冒号 < 0) {
    短链部分 = 路径;
  } else {
    短链部分 = 路径.slice(0, 冒号);
    管理密码 = 路径.slice(冒号 + 1);
  }
  return { 角色, 短链: (短链部分 || '').replace(/^~/, ''), 管理密码, 扩展名, 文件名 };
}

// ---------- 通用小工具 ----------
function 转义网页字符(文本) {
  return String(文本 ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function 随机字符串(长度, 字符表) {
  const 随机值 = new Uint8Array(长度);
  crypto.getRandomValues(随机值);
  let 结果 = '';
  for (const 值 of 随机值) 结果 += 字符表[值 % 字符表.length];
  return 结果;
}

async function 求哈希(文本) {
  const 数据 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(文本));
  return [...new Uint8Array(数据)].map((字节) => 字节.toString(16).padStart(2, '0')).join('');
}

function 返回JSON(对象, 状态码 = 200) {
  return new Response(JSON.stringify(对象), {
    status: 状态码,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function 返回错误(提示, 状态码 = 400) {
  return 返回JSON({ 成功: false, 错误: 提示, error: 提示 }, 状态码);
}

function 解析过期秒数(输入) {
  if (输入 === undefined || 输入 === null || 输入 === '') return 默认过期秒数;
  const 文本 = String(输入).trim().toLowerCase();
  const 匹配 = 文本.match(/^(\d+(?:\.\d+)?)\s*([smhd])?$/);
  if (!匹配) return 默认过期秒数;
  const 数值 = parseFloat(匹配[1]);
  const 单位 = 匹配[2] || 's';
  const 倍数 = { s: 1, m: 60, h: 3600, d: 86400 }[单位];
  return Math.min(7776000, Math.max(60, Math.floor(数值 * 倍数)));
}

function 是合法网址(文本) {
  try {
    const 地址 = new URL(String(文本).trim());
    return 地址.protocol === 'http:' || 地址.protocol === 'https:';
  } catch { return false; }
}

function 站点标题(env) {
  return (env.SITE_TITLE || 'AiMiの上传').toString();
}

function 基础地址(request, env) {
  if (env.DEPLOY_URL) return String(env.DEPLOY_URL).replace(/\/$/, '');
  return new URL(request.url).origin;
}

// ---------- 存储层：Telegram 存内容，KV 只存元数据 ----------
// KV 记录（键：paste:<短链>）：{ 短链, 类型, tg_file_id, tg_message_id, 文件名, 文件类型, 大小,
// 创建/最后修改/过期时间, 过期秒数, 密码哈希, 管理密钥哈希, 是否跳转, lang, highlightLanguage }
// 类型：文本 / 文件 / 链接。
// 变量名：TG_BOT_TOKEN、TG_CHAT_ID、PB、SITE_TITLE、DEPLOY_URL。
function TG已配置(env) {
  return Boolean(env.TG_BOT_TOKEN && env.TG_CHAT_ID);
}

function TG错误(状态码, 提示) {
  const 错误 = new Error(提示);
  错误.status = 状态码;
  return 错误;
}

function 默认上传文件名(短链, 输入) {
  if (输入.文件名) return 输入.文件名;
  if (输入.高亮语言 === 'markdown') return 短链 + '.md';
  const 类型后缀 = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf', 'video/mp4': '.mp4', 'audio/mpeg': '.mp3' };
  if (类型后缀[输入.文件类型]) return 短链 + 类型后缀[输入.文件类型];
  return 短链 + '.txt';
}

async function 上传到Telegram(env, 数据, 文件名, 文件类型) {
  if (!TG已配置(env)) throw TG错误(500, '未配置 Telegram，请在 Worker 后台配好 TG_BOT_TOKEN 和 TG_CHAT_ID');
  const 表单 = new FormData();
  表单.append('chat_id', env.TG_CHAT_ID);
  表单.append('document', new File([数据], 文件名, { type: 文件类型 || 'application/octet-stream' }));
  let 响应;
  try {
    响应 = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendDocument`, { method: 'POST', body: 表单 });
  } catch {
    throw TG错误(502, '上传到 Telegram 失败，请稍后重试');
  }
  if (!响应.ok) {
    let 描述 = '';
    try { const d = await 响应.json(); 描述 = d.description || ''; } catch {}
    console.error('Telegram sendDocument 失败:', 响应.status, 描述);
    throw TG错误(502, '上传到 Telegram 失败，请稍后重试');
  }
  const 数据体 = await 响应.json();
  const 结果 = 数据体.result || {};
  let fileId;
  if (结果.video) fileId = 结果.video.file_id;
  else if (结果.audio) fileId = 结果.audio.file_id;
  else if (结果.voice) fileId = 结果.voice.file_id;
  else if (结果.document) fileId = 结果.document.file_id;
  else if (结果.sticker) fileId = 结果.sticker.file_id;
  if (!fileId) {
    console.error('Telegram 返回无 fileId:', 数据体);
    throw TG错误(502, '上传到 Telegram 失败，请稍后重试');
  }
  return { file_id: fileId, message_id: 结果.message_id };
}

// getFile 拿 file_path，3 次重试，延迟 200/400/800ms
async function 获取TG文件路径(env, fileId) {
  const 延迟 = [200, 400, 800];
  let 最后错误 = null;
  for (let 尝试 = 0; 尝试 < 3; 尝试++) {
    try {
      const 响应 = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`);
      if (响应.ok) {
        const 数据体 = await 响应.json();
        if (数据体.ok && 数据体.result && 数据体.result.file_path) return 数据体.result.file_path;
        最后错误 = new Error('Telegram 未返回 file_path');
      } else {
        最后错误 = TG错误(502, '获取文件失败');
        if (!(响应.status === 429 || 响应.status >= 500)) break;
      }
    } catch (e) { 最后错误 = e; }
    if (尝试 < 2) await new Promise((r) => setTimeout(r, 延迟[尝试]));
  }
  console.error('getFile 失败 (3 次重试后):', 最后错误);
  throw TG错误(502, '获取文件失败，请稍后重试');
}

async function 取回TG文件响应(env, fileId, request) {
  const 路径 = await 获取TG文件路径(env, fileId);
  const 头 = new Headers();
  const Range头 = request && request.headers.get('Range');
  if (Range头) 头.set('Range', Range头);
  const 响应 = await fetch(`https://api.telegram.org/file/bot${env.TG_BOT_TOKEN}/${路径}`, { headers: 头 });
  if (!响应.ok) {
    console.error('获取 TG 文件内容失败:', 响应.status);
    throw TG错误(502, '获取文件失败，请稍后重试');
  }
  return 响应;
}

async function 读取记录(env, 短链) {
  const 记录 = await env.PB.get('paste:' + 短链, 'json');
  if (!记录) return null;
  if (记录.过期时间 && Date.now() > 记录.过期时间) {
    await 删除记录(env, 记录).catch(() => {});
    return null;
  }
  return 记录;
}

async function 保存记录(env, 记录) {
  const 剩余秒数 = Math.max(60, Math.floor((记录.过期时间 - Date.now()) / 1000));
  await env.PB.put('paste:' + 记录.短链, JSON.stringify(记录), { expirationTtl: 剩余秒数 });
}

// 删除只删 KV，TG 里的消息保留（没有 file_id 就访问不到）
async function 删除记录(env, 记录) {
  await env.PB.delete('paste:' + 记录.短链);
}

async function 读取内容响应(env, 记录, request) {
  if (!记录.tg_file_id) return null;
  return await 取回TG文件响应(env, 记录.tg_file_id, request);
}

async function 生成不重复短链(env, 自定义) {
  if (自定义) {
    if (!自定义短链规则.test(自定义)) return { 错误: '自定义短链只能用 4 到 32 位字母、数字、下划线或连字符' };
    if (await env.PB.get('paste:' + 自定义)) return { 错误: '这个短链已经被占用了，换一个试试' };
    return { 短链: 自定义 };
  }
  for (let 尝试 = 0; 尝试 < 10; 尝试++) {
    const 候选 = 随机字符串(自动短链长度, 短链字符表);
    if (!(await env.PB.get('paste:' + 候选))) return { 短链: 候选 };
  }
  return { 错误: '短链生成失败，请重试' };
}

async function 检查密码(记录, 明文密码) {
  if (!记录.密码哈希) return true;
  if (!明文密码) return false;
  return (await 求哈希(明文密码)) === 记录.密码哈希;
}

async function 检查管理密钥(记录, 管理密钥) {
  if (!管理密钥) return false;
  return (await 求哈希(管理密钥)) === 记录.管理密钥哈希;
}

// ---------- 页面外壳（薄壳：真正的界面在嵌着的 view.js 里） ----------
function 外壳页(标题, 环境, 模式, 短链, 提示, 额外) {
  const 附加 = 额外 || {};
  const 语言 = 附加.lang ? '" data-lang="' + 转义网页字符(附加.lang) : '';
  const 格式 = 附加.format ? '" data-format="' + 转义网页字符(附加.format) : '';
  const 规范 = 附加.canonical ? '<link rel="canonical" href="' + 转义网页字符(附加.canonical) + '">'
    + '<meta property="og:url" content="' + 转义网页字符(附加.canonical) + '">' : '';
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + 转义网页字符(标题) + ' - ' + 转义网页字符(站点标题(环境)) + '</title>'
    + 规范
    + '<link rel="stylesheet" href="/style.css?v=2"></head>'
    + '<body data-mode="' + 转义网页字符(模式) + '" data-id="' + 转义网页字符(短链 || '') + '" data-提示="' + 转义网页字符(提示 || '') + 语言 + 格式 + '">'
    + '<div class="wrap"><div id="应用"><p class="提示">正在加载……</p></div></div>'
    + '<script src="/view.js?v=2"></script></body></html>';
}

// ---------- 创建：兼容网页表单、JSON ----------
// 表单字段：c=内容，e=过期（7d / 10m / 秒数），s=管理密码，n=自定义短链，p=私密长短链，lang=高亮语言
// 扩展字段：password=访问密码，redirect=1 为链接跳转；JSON 字段：content / custom / expiry / password / redirect / lang
async function 读取创建输入(request) {
  const 类型 = (request.headers.get('content-type') || '').toLowerCase();
  const 查询 = new URL(request.url).searchParams;
  const 输入 = { 文本: null, 数据: null, 文件名: '', 文件类型: 'text/plain', 过期输入: '', 自定义: '', 管理密码: '', 访问密码: '', 是否跳转: false, 是否私密: false, 高亮语言: '' };
  const 取值 = (对象, ...键名) => { for (const 键 of 键名) { const 值 = 对象.get ? 对象.get(键) : 对象[键]; if (值 !== null && 值 !== undefined && 值 !== '') return 值; } return ''; };
  if (类型.includes('application/json')) {
    const 对象 = await request.json().catch(() => ({}));
    输入.文本 = 取值(对象, 'content', 'c', 'text');
    输入.文件名 = 取值(对象, 'filename', '文件名');
    输入.文件类型 = 取值(对象, 'contentType', 'mime') || 'text/plain';
    输入.过期输入 = 取值(对象, 'expiry', 'e', 'expire');
    输入.自定义 = String(取值(对象, 'custom', 'n', 'slug') || '').replace(/^~/, '');
    输入.管理密码 = 取值(对象, 'adminPassword', 's');
    输入.访问密码 = 取值(对象, 'password', '访问密码');
    输入.高亮语言 = 解析高亮语言(取值(对象, 'lang', 'highlightLanguage', 'language'));
    输入.是否跳转 = 取值(对象, 'redirect', '跳转') === true || 取值(对象, 'redirect') === '1' || 取值(对象, 'redirect') === 'true';
    输入.是否私密 = 取值(对象, 'private', 'p') === true || 取值(对象, 'private') === '1';
  } else if (类型.includes('multipart/form-data') || 类型.includes('application/x-www-form-urlencoded')) {
    const 表单 = await request.formData();
    const 内容项 = 表单.get('c') ?? 表单.get('content') ?? 表单.get('file');
    if (内容项 instanceof File || (内容项 && typeof 内容项.arrayBuffer === 'function')) {
      输入.数据 = new Uint8Array(await 内容项.arrayBuffer());
      输入.文件名 = 内容项.name || '';
      输入.文件类型 = 内容项.type || 'application/octet-stream';
      if (输入.文件类型.startsWith('text/') || 输入.文件类型 === 'application/json') {
        try { 输入.文本 = new TextDecoder().decode(输入.数据); } catch { 输入.文本 = null; }
      }
    } else if (typeof 内容项 === 'string') {
      输入.文本 = 内容项;
      输入.文件名 = 取值(表单, 'filename', 'F') || '';
    }
    输入.过期输入 = 取值(表单, 'e', 'expiry', 'expire');
    输入.自定义 = String(取值(表单, 'n', 'custom', 'slug') || '').replace(/^~/, '');
    输入.管理密码 = 取值(表单, 's', 'adminPassword');
    输入.访问密码 = 取值(表单, 'password', '访问密码');
    输入.高亮语言 = 解析高亮语言(取值(表单, 'lang', 'highlightLanguage', 'language'));
    输入.是否跳转 = 取值(表单, 'redirect', '跳转') === '1' || 取值(表单, 'redirect') === 'true';
    输入.是否私密 = 表单.has('p') || 取值(表单, 'private') === '1';
  } else {
    输入.文本 = await request.text();
    输入.过期输入 = 查询.get('e') || '';
    输入.自定义 = (查询.get('n') || '').replace(/^~/, '');
    输入.管理密码 = 查询.get('s') || '';
    输入.访问密码 = 查询.get('password') || '';
    输入.高亮语言 = 解析高亮语言(查询.get('lang') || '');
    输入.是否跳转 = 查询.get('redirect') === '1';
    输入.是否私密 = 查询.has('p');
  }
  return 输入;
}

function 创建结果地址(request, env, 记录, 管理密钥, 是否自定义) {
  const 根 = 基础地址(request, env);
  const 显示短链 = 是否自定义 ? '~' + 记录.短链 : 记录.短链;
  return {
    成功: true,
    url: 记录.是否跳转 ? 根 + '/u/' + 显示短链 : 根 + '/' + 显示短链,
    manageUrl: 根 + '/' + 记录.短链 + ':' + 管理密钥,
    expirationSeconds: 记录.过期秒数,
    createdAt: new Date(记录.创建时间).toISOString(),
    expireAt: new Date(记录.过期时间).toISOString(),
    lastModifiedAt: new Date(记录.最后修改时间).toISOString(),
    sizeBytes: 记录.大小,
    location: 'TG',
    filename: 记录.文件名 || undefined,
    highlightLanguage: 记录.highlightLanguage || undefined,
    lang: 记录.highlightLanguage || undefined,
  };
}

async function 处理创建(request, env) {
  let 输入;
  try { 输入 = await 读取创建输入(request); } catch { return 返回错误('请求内容解析失败', 400); }
  const 文本字节数 = 输入.文本 !== null ? new TextEncoder().encode(输入.文本).length : 0;
  const 数据大小 = 输入.数据 ? 输入.数据.length : 文本字节数;
  if (!输入.文本 && !输入.数据) return 返回错误('内容不能为空', 400);
  if (数据大小 > 单次上传上限) return 返回错误('单个文件最大 10MB，请换小一点的内容', 413);
  if (输入.是否跳转 && (!输入.文本 || !是合法网址(输入.文本))) return 返回错误('链接跳转模式下，内容必须是一个网址', 400);
  if (!TG已配置(env)) return 返回错误('未配置 Telegram，请在 Worker 后台配好 TG_BOT_TOKEN 和 TG_CHAT_ID', 500);
  const 过期秒数 = 解析过期秒数(输入.过期输入);
  let 短链结果;
  if (输入.是否私密 && !输入.自定义) {
    for (let 尝试 = 0; 尝试 < 10; 尝试++) {
      const 候选 = 随机字符串(24, 短链字符表);
      if (!(await env.PB.get('paste:' + 候选))) { 短链结果 = { 短链: 候选 }; break; }
    }
    if (!短链结果) return 返回错误('短链生成失败，请重试', 500);
  } else {
    短链结果 = await 生成不重复短链(env, 输入.自定义 || undefined);
    if (短链结果.错误) return 返回错误(短链结果.错误, 409);
  }
  const 短链 = 短链结果.短链;
  const 管理密钥 = 输入.管理密码 || 随机字符串(20, 管理密钥字符表);
  const 现在 = Date.now();
  const 是否文本 = 输入.文本 !== null && (!输入.文件名 || 输入.文件类型.startsWith('text/') || 输入.文件类型 === 'application/json');
  const 记录 = {
    短链, 类型: 输入.是否跳转 ? '链接' : (是否文本 && !输入.文件名 ? '文本' : '文件'),
    tg_file_id: '', tg_message_id: '', 文件名: 输入.文件名 || '',
    文件类型: 输入.文件类型 || 'text/plain', 大小: 数据大小,
    创建时间: 现在, 最后修改时间: 现在, 过期时间: 现在 + 过期秒数 * 1000, 过期秒数,
    密码哈希: 输入.访问密码 ? await 求哈希(输入.访问密码) : '',
    管理密钥哈希: await 求哈希(管理密钥), 是否跳转: 输入.是否跳转,
    lang: 输入.高亮语言 || '', highlightLanguage: 输入.高亮语言 || '',
  };
  const 待传数据 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本 || '');
  const 上传文件名 = 默认上传文件名(短链, 输入);
  let 上传结果;
  try {
    上传结果 = await 上传到Telegram(env, 待传数据, 上传文件名, 记录.文件类型);
  } catch (错误) {
    if (错误.status) return 返回错误(错误.message, 错误.status);
    throw 错误;
  }
  记录.tg_file_id = 上传结果.file_id;
  记录.tg_message_id = 上传结果.message_id;
  记录.文件名 = 上传文件名;
  await 保存记录(env, 记录);
  return 返回JSON(创建结果地址(request, env, 记录, 管理密钥, Boolean(输入.自定义)), 201);
}

async function 处理更新(request, env, 记录, 管理密钥) {
  let 输入;
  try { 输入 = await 读取创建输入(request); } catch { return 返回错误('请求内容解析失败', 400); }
  if (!输入.文本 && !输入.数据) return 返回错误('内容不能为空', 400);
  const 数据大小 = 输入.数据 ? 输入.数据.length : new TextEncoder().encode(输入.文本 || '').length;
  if (数据大小 > 单次上传上限) return 返回错误('单个文件最大 10MB', 413);
  if (!TG已配置(env)) return 返回错误('未配置 Telegram，请在 Worker 后台配好 TG_BOT_TOKEN 和 TG_CHAT_ID', 500);
  const 过期秒数 = 解析过期秒数(输入.过期输入);
  const 现在 = Date.now();
  const 是否文本 = 输入.文本 !== null;
  const 待传数据 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本 || '');
  const 上传文件名 = 默认上传文件名(记录.短链, { ...输入, 文件名: 输入.文件名 || 记录.文件名 });
  let 上传结果;
  try {
    上传结果 = await 上传到Telegram(env, 待传数据, 上传文件名, 输入.文件类型 || 记录.文件类型);
  } catch (错误) {
    if (错误.status) return 返回错误(错误.message, 错误.status);
    throw 错误;
  }
  记录.tg_file_id = 上传结果.file_id;
  记录.tg_message_id = 上传结果.message_id;
  记录.大小 = 数据大小; 记录.最后修改时间 = 现在;
  记录.过期秒数 = 过期秒数; 记录.过期时间 = 现在 + 过期秒数 * 1000;
  记录.文件名 = 上传文件名; 记录.文件类型 = 输入.文件类型 || 记录.文件类型;
  记录.类型 = 输入.是否跳转 ? '链接' : (是否文本 && !输入.文件名 ? '文本' : '文件');
  记录.是否跳转 = 输入.是否跳转;
  if (输入.访问密码) 记录.密码哈希 = await 求哈希(输入.访问密码);
  if (输入.高亮语言) { 记录.lang = 输入.高亮语言; 记录.highlightLanguage = 输入.高亮语言; }
  await 保存记录(env, 记录);
  return 返回JSON(创建结果地址(request, env, 记录, 管理密钥, false));
}

// ---------- 读取：原文 raw ----------
// Content-Type 优先级：?mime= > .ext 的 mime > 文件名 mime > text/plain；再过清洗 mime，文档类型/禁用类型一律改纯文本，原文地址永不渲染成网页。
// 响应头：nosniff 一律加；非纯媒体加 CSP sandbox；有 lang 加 X-PB-Highlight-Language；?a 或 ?download 时强制下载，有文件名时加 filename*=UTF-8''编码文件名。
function 决定原文类型(request, 记录, 解析) {
  const 查询 = new URL(request.url).searchParams;
  const mime参数 = 查询.get('mime') || '';
  const 扩展名类型 = 解析.扩展名 ? 扩展名对应类型(解析.扩展名) : '';
  const 文件名 = 解析.文件名 || 记录.文件名 || '';
  const 文件名类型 = 文件名 && 文件名.includes('.') ? 扩展名对应类型(文件名.slice(文件名.lastIndexOf('.'))) : '';
  const 原始 = mime参数 || 扩展名类型 || 文件名类型 || 纯文本类型;
  return 补文本编码(清洗mime(原始));
}

async function 取回内容文本(env, 记录) {
  if (!记录.tg_file_id) return null;
  const 响应 = await 取回TG文件响应(env, 记录.tg_file_id, null);
  const 缓冲 = await 响应.arrayBuffer();
  return new TextDecoder().decode(缓冲);
}

function 返回原始内容(request, 记录, 内容, 解析, 选项) {
  const 地址 = new URL(request.url);
  const 是否下载 = 地址.searchParams.has('a') || 地址.searchParams.has('download');
  const 类型 = 决定原文类型(request, 记录, 解析);
  const 本体 = mime本体(类型) || 'text/plain';
  const 头 = {
    'content-type': 类型,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  };
  if (!是否纯媒体(本体)) 头['content-security-policy'] = 原文沙箱策略;
  const 暴露头 = ['Content-Disposition'];
  const 语言 = 记录.highlightLanguage || 记录.lang || '';
  if (语言) {
    头['x-pb-highlight-language'] = 语言;
    暴露头.push('X-PB-Highlight-Language');
  }
  const 返回文件名 = 解析.文件名 || 记录.文件名 || '';
  const 处置 = 是否下载 ? 'attachment' : 'inline';
  头['content-disposition'] = 返回文件名
    ? 处置 + "; filename*=UTF-8''" + encodeURIComponent(返回文件名)
    : 处置;
  头['access-control-expose-headers'] = 暴露头.join(', ');
  if (记录.最后修改时间) 头['last-modified'] = new Date(记录.最后修改时间).toUTCString();
  if (选项 && 选项.是否HEAD) {
    头['content-length'] = String(记录.大小);
    return new Response(null, { status: 200, headers: 头 });
  }
  if (内容 instanceof Response) {
    // TG 流式返回：保留 TG 的状态码（200/206），透传 Content-Range，Content-Type 等按本站规则覆盖
    if (内容.headers.get('content-range')) 头['content-range'] = 内容.headers.get('content-range');
    if (内容.headers.get('content-length')) 头['content-length'] = 内容.headers.get('content-length');
    return new Response(内容.body, { status: 内容.status, headers: 头 });
  }
  return new Response(内容, { status: 200, headers: 头 });
}

async function 校验查看密码(request, env, 记录) {
  if (!记录.密码哈希) return '通过';
  const 查询 = new URL(request.url).searchParams;
  const 密码 = 查询.get('pwd') || 查询.get('password') || request.headers.get('x-access-password') || '';
  if (!密码) return '需要密码';
  return (await 检查密码(记录, 密码)) ? '通过' : '密码错误';
}

function 元数据对象(记录) {
  return {
    成功: true, 短链: 记录.短链, name: 记录.短链,
    大小: 记录.大小, sizeBytes: 记录.大小,
    创建时间: new Date(记录.创建时间).toISOString(), createdAt: new Date(记录.创建时间).toISOString(),
    过期时间: new Date(记录.过期时间).toISOString(), expireAt: new Date(记录.过期时间).toISOString(),
    lastModifiedAt: new Date(记录.最后修改时间).toISOString(),
    文件名: 记录.文件名 || undefined, filename: 记录.文件名 || undefined,
    highlightLanguage: 记录.highlightLanguage || 记录.lang || undefined,
    lang: 记录.highlightLanguage || 记录.lang || undefined,
    类型: 记录.类型, location: 记录.tg_file_id ? 'TG' : 'KV',
  };
}

async function 处理原文(request, env, 记录, 解析, 地址, 是否HEAD) {
  if (记录.类型 === '链接' && 地址.searchParams.has('go')) {
    const 目标 = await 取回内容文本(env, 记录);
    if (!目标 || !是合法网址(目标)) return 返回错误('cannot parse paste content as a legal URL', 400);
    return new Response(null, { status: 302, headers: { location: 目标.trim() } });
  }
  const 内容响应 = await 读取内容响应(env, 记录, request);
  if (内容响应 === null) return 返回错误('内容读取失败', 500);
  return 返回原始内容(request, 记录, 内容响应, 解析, { 是否HEAD });
}

// ---------- 后台管理：只看没过期的内容 ----------
// 地址和密码都走变量：ADMIN_PATH（wrangler.toml [vars]，默认 qing，改了就换地址），
// ADMIN_PASSWORD（Worker Secret，绝不进仓库）。登录成功后发一个 7 天的 cookie，
// 值是 SHA-256(密码 + ':admin')，每次请求都重新算一遍比对，不存服务端会话。
function 后台路径(env) {
  const 路径 = String(env.ADMIN_PATH || 'qing').replace(/^\/+|\/+$/g, '');
  return 路径 || 'qing';
}
function 后台令牌(env) {
  if (!env.ADMIN_PASSWORD) return Promise.resolve('');
  return 求哈希(String(env.ADMIN_PASSWORD) + ':admin');
}

async function 后台已登录(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const cookie = request.headers.get('cookie') || '';
  const 令牌 = (cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith('admin=')) || '').slice(6);
  if (!令牌) return false;
  return 令牌 === await 后台令牌(env);
}

function 后台页(标题, env, 正文) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + 转义网页字符(标题) + ' - ' + 转义网页字符(站点标题(env)) + '</title>'
    + '<link rel="stylesheet" href="/style.css?v=2">'
    + '<style>table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #334155;vertical-align:top}th{color:#94a3b8}td{word-break:break-all}.删{padding:5px 10px;font-size:13px}</style></head>'
    + '<body><div class="wrap">' + 正文 + '</div></body></html>';
}

function 格式化日期(时间戳) {
  if (!时间戳) return '-';
  return new Date(时间戳).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function 格式化文件大小(字节数) {
  const 大小 = Number(字节数) || 0;
  if (大小 < 1024) return 大小 + ' 字节';
  if (大小 < 1024 * 1024) return (大小 / 1024).toFixed(1) + ' KB';
  return (大小 / 1024 / 1024).toFixed(2) + ' MB';
}

async function 列出未过期记录(env) {
  const 全部 = [];
  let 游标;
  do {
    const 页 = await env.PB.list({ prefix: 'paste:', limit: 1000, cursor: 游标 });
    for (const 键 of 页.keys) {
      const 记录 = await env.PB.get(键.name, 'json');
      if (!记录) continue;
      if (记录.过期时间 && 记录.过期时间 <= Date.now()) continue;
      全部.push(记录);
    }
    游标 = 页.cursor;
  } while (游标);
  全部.sort((a, b) => (b.创建时间 || 0) - (a.创建时间 || 0));
  return 全部;
}

async function 处理后台(request, env) {
  const 地址 = new URL(request.url);
  const 方法 = request.method.toUpperCase();
  const 路径 = 地址.pathname.replace(/\/+$/, '') || '/';
  if (!env.ADMIN_PASSWORD) return 返回错误('未配置后台密码', 500);
  const 管理根 = '/' + 后台路径(env);

  if (路径 === 管理根 + '/logout') {
    return new Response(null, { status: 302, headers: { location: 管理根, 'set-cookie': 'admin=; Path=' + 管理根 + '; Max-Age=0; HttpOnly; SameSite=Lax; Secure' } });
  }

  if (方法 === 'POST' && 路径 === 管理根) {
    const 表单 = await request.formData().catch(() => null);
    const 密码 = 表单 ? String(表单.get('password') || '') : '';
    if (密码 && (await 求哈希(密码)) === (await 求哈希(String(env.ADMIN_PASSWORD)))) {
      const 令牌 = await 后台令牌(env);
      return new Response(null, { status: 302, headers: { location: 管理根, 'set-cookie': 'admin=' + 令牌 + '; Path=' + 管理根 + '; Max-Age=604800; HttpOnly; SameSite=Lax; Secure' } });
    }
    return new Response(后台页('后台登录', env, '<h1>后台登录</h1><p class="错误">密码错误，请重试</p><form method="post" action="' + 管理根 + '"><label>后台密码</label><input type="password" name="password" autofocus><div style="margin-top:14px"><button type="submit">登录</button></div></form>'), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  if (方法 === 'POST' && 路径 === 管理根 + '/delete') {
    if (!(await 后台已登录(request, env))) return 返回错误('未登录', 401);
    const 表单 = await request.formData().catch(() => null);
    const 短链 = 表单 ? String(表单.get('短链') || '') : '';
    const 记录 = 短链 ? await 读取记录(env, 短链) : null;
    if (记录) await 删除记录(env, 记录);
    return new Response(null, { status: 302, headers: { location: 管理根 } });
  }

  // 删除选中：表单里多个同名 选中 字段
  if (方法 === 'POST' && 路径 === 管理根 + '/delete-selected') {
    if (!(await 后台已登录(request, env))) return 返回错误('未登录', 401);
    const 表单 = await request.formData().catch(() => null);
    const 选中 = 表单 ? 表单.getAll('选中') : [];
    for (const 短链 of 选中) {
      const 记录 = await 读取记录(env, String(短链));
      if (记录) { try { await 删除记录(env, 记录); } catch {} }
    }
    return 返回JSON({ 成功: true, 已删除: 选中.length });
  }

  if (方法 !== 'GET' || 路径 !== 管理根) return 返回错误('不支持的方法', 405);
  if (!(await 后台已登录(request, env))) {
    return new Response(后台页('后台登录', env, '<h1>后台登录</h1><form method="post" action="' + 管理根 + '"><label>后台密码</label><input type="password" name="password" autofocus><div style="margin-top:14px"><button type="submit">登录</button></div></form>'), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const 记录列表 = await 列出未过期记录(env);
  const 行 = 记录列表.map((记录) => {
    const 短链 = 记录.短链;
    const 名称 = 记录.文件名 || 短链;
    const 类型 = 记录.类型 || (记录.是否跳转 ? '链接' : '文本');
    return '<tr><td><input type="checkbox" class="选" value="' + 转义网页字符(短链) + '"></td><td><a href="/d/' + 转义网页字符(短链) + '">' + 转义网页字符(短链) + '</a><br><a href="/' + 转义网页字符(短链) + '">原文</a></td>'
      + '<td>' + 转义网页字符(名称) + '</td><td>' + 转义网页字符(类型) + '</td>'
      + '<td>' + 格式化文件大小(记录.大小) + '</td>'
      + '<td>' + 格式化日期(记录.创建时间) + '</td><td>' + 格式化日期(记录.过期时间) + '</td>'
      + '<td><form method="post" action="' + 管理根 + '/delete" onsubmit="return confirm(\'确定删除 ' + 转义网页字符(短链) + ' 吗？\')"><input type="hidden" name="短链" value="' + 转义网页字符(短链) + '"><button class="危险 删" type="submit">删除</button></form></td></tr>';
  }).join('');
  const 正文 = '<h1>后台管理</h1><p class="sub">未过期的内容 ' + 记录列表.length + ' 条（过期的不显示） · <a href="' + 管理根 + '/logout">退出登录</a></p>'
    + '<div style="margin-bottom:14px"><button class="危险" type="button" onclick="删除选中()">删除选中</button></div>'
    + '<div class="card"><table><tr><th><input type="checkbox" title="全选" onclick="document.querySelectorAll(\'.选\').forEach(c=>c.checked=this.checked)"></th><th>短链</th><th>名称</th><th>类型</th><th>大小</th><th>上传日期</th><th>过期时间</th><th>操作</th></tr>'
    + (行 || '<tr><td colspan="8" class="提示">没有未过期的内容</td></tr>') + '</table></div>'
    + '<script>async function 删除选中(){const 选中的=[...document.querySelectorAll(".选:checked")].map(c=>c.value);if(!选中的.length){alert("先勾选要删除的内容");return}if(!confirm("确定删除选中的 "+选中的.length+" 条吗？此操作不可恢复。"))return;const 数据=new FormData();选中的.forEach(s=>数据.append("选中",s));await fetch("' + 管理根 + '/delete-selected",{method:"POST",body:数据,credentials:"same-origin"});location.reload()}</script>';
  return new Response(后台页('后台管理', env, 正文), { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

// ---------- 路由 ----------
export async function 处理请求(request, env) {
    try {
      const 地址 = new URL(request.url);
      const 方法 = request.method.toUpperCase();
      const 是否HEAD = 方法 === 'HEAD';
      const 有效方法 = 是否HEAD ? 'GET' : 方法;
      const 路径 = 地址.pathname.replace(/\/+$/, '') || '/';
      const 段 = 路径.split('/').filter(Boolean);

      if (路径 === '/' && 方法 === 'POST') return await 处理创建(request, env);
      if (路径 === '/api' && 有效方法 === 'GET') {
        return 返回JSON({ 成功: true, 说明: 'AiMiの上传接口', 创建: 'POST / 或 POST /api/paste（字段 c/e/s/n/p/lang，见中文说明）', 读取: 'GET /短链（原文）/raw/短链（原文别名）/d/短链（查看页）/a/短链（文章）/u/短链（跳转）/m/短链（元数据）', 更新: 'PUT /短链:管理密钥', 删除: 'DELETE /短链:管理密钥' });
      }
      if (路径 === '/api/config' && 有效方法 === 'GET') {
        return 返回JSON({ 成功: true, 默认过期秒数, 最长过期秒数: 7776000, 单次上传上限字节: 单次上传上限, 文本存入键值上限字节: 文本存入键值上限, 过期选项, 常用高亮语言, 跳转内容上限字节: 跳转内容上限, telegramConfigured: TG已配置(env), telegram配置: TG已配置(env) });
      }
      if (路径 === '/api/paste' && 方法 === 'POST') return await 处理创建(request, env);

      // 后台管理（地址是 ADMIN_PATH 变量）：只看没过期的内容（在通用短链解析之前拦截，不能当成短链）
      if (段[0] === 后台路径(env)) return await 处理后台(request, env);

      // /api/paste/<短链>：元数据 / 更新 / 删除（管理密钥放 ?admin= 或 x-admin-key 请求头）
      if (段[0] === 'api' && 段[1] === 'paste' && 段[2]) {
        const 解析 = 解析路径('/' + 段[2]);
        const 记录 = await 读取记录(env, 解析.短链);
        if (!记录) return 返回错误('内容不存在或已过期', 404);
        const 管理密钥 = 地址.searchParams.get('admin') || request.headers.get('x-admin-key') || '';
        if (有效方法 === 'GET') {
          const 校验 = await 校验查看密码(request, env, 记录);
          if (校验 !== '通过') return 返回错误(校验 === '需要密码' ? '需要访问密码' : '访问密码错误', 401);
          if (是否HEAD) return new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
          return 返回JSON(元数据对象(记录));
        }
        if (方法 === 'PUT' || 方法 === 'DELETE') {
          if (!(await 检查管理密钥(记录, 管理密钥))) return 返回错误('管理密钥错误', 403);
          if (方法 === 'DELETE') { await 删除记录(env, 记录); return 返回JSON({ 成功: true, 已删除: true }); }
          return await 处理更新(request, env, 记录, 管理密钥);
        }
        return 返回错误('不支持的方法', 405);
      }

      // /raw/<短链...>：原文别名，永远返回原文，不管 Accept 头
      let 解析;
      if (段[0] === 'raw' && 段.length >= 2) {
        解析 = 解析路径('/' + 段.slice(1).join('/'));
        解析.角色 = 'raw';
      } else {
        // 注意：这里用 地址.pathname（不去掉末尾 /），不能用已去掉末尾 / 的 路径：
        // '/e/'、'/d/' 这类空名字的地址，去掉末尾 / 会变成 '/e'、'/d'，解析路径
        // 就会把 e/d 当成短链，返回 404 而不是 400 invalid path: paste name is empty。
        解析 = 解析路径(地址.pathname);
      }
      if (!解析.短链) return 返回错误('invalid path: paste name is empty', 400);
      if (!/^[A-Za-z0-9+_\-[\]*$@,;]{1,32}$/.test(解析.短链)) return 返回错误('短链格式不正确', 400);
      // /h/ 不存在：任何 /h/ 请求一律 404，不查记录、不验密码
      if (解析.角色 === 'h') return 返回错误('内容不存在或已过期', 404);
      const 记录 = await 读取记录(env, 解析.短链);
      if (!记录) {
        if (有效方法 === 'GET' && (request.headers.get('accept') || '').includes('text/html') && (解析.角色 === 'd' || 解析.角色 === 'a')) {
          return new Response(外壳页('内容不存在', env, '不存在', 解析.短链), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        return 返回错误('内容不存在或已过期', 404);
      }
      const 校验 = await 校验查看密码(request, env, 记录);
      if (校验 !== '通过') {
        const 是浏览器 = (request.headers.get('accept') || '').includes('text/html');
        if (是浏览器 && 解析.角色 !== 'm') {
          return new Response(外壳页('需要访问密码', env, '密码', 解析.短链, 校验 === '密码错误' ? '访问密码错误，请重试' : ''), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        return 返回错误(校验 === '需要密码' ? '需要访问密码' : '访问密码错误', 401);
      }

      // PUT / DELETE 只在原文路由上（/api/paste 除外，上面已处理）
      if ((方法 === 'PUT' || 方法 === 'DELETE') && (!解析.角色 || 解析.角色 === 'raw')) {
        const 管理密钥 = 解析.管理密码 || 地址.searchParams.get('admin') || request.headers.get('x-admin-key') || '';
        if (!(await 检查管理密钥(记录, 管理密钥))) return 返回错误('管理密钥错误', 403);
        if (方法 === 'DELETE') { await 删除记录(env, 记录); return 返回JSON({ 成功: true, 已删除: true }); }
        return await 处理更新(request, env, 记录, 管理密钥);
      }
      if (有效方法 !== 'GET') return 返回错误('不支持的方法', 405);

      // 管理页：/<短链>:<管理密钥>，管理密钥对了就显示管理外壳
      if (!解析.角色 && 解析.管理密码 && (await 检查管理密钥(记录, 解析.管理密码))) {
        if (是否HEAD) return new Response(null, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
        return new Response(外壳页('管理内容', env, '管理', 解析.短链), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      }

      const 根地址 = 基础地址(request, env);
      switch (解析.角色) {
        case 'm': {
          if (是否HEAD) return new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
          return 返回JSON(元数据对象(记录));
        }
        case 'u': {
          if (记录.大小 > 跳转内容上限) return 返回错误(`URL too long to be redirected (max ${跳转内容上限} bytes)`, 400);
          const 目标 = await 取回内容文本(env, 记录);
          if (!目标 || !是合法网址(目标)) return 返回错误('cannot parse paste content as a legal URL', 400);
          return new Response(null, { status: 302, headers: { location: 目标.trim() } });
        }
        case 'a': {
          const 规范地址 = 根地址 + '/a/' + 解析.短链;
          if (是否HEAD) return new Response(null, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return new Response(外壳页('文章', env, '文章', 解析.短链, '', { canonical: 规范地址, format: 'markdown' }), { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        case 'h': {
          return 返回错误('内容不存在或已过期', 404);
        }
        case 'd': {
          // 显示页：扩展名决定高亮语言，?lang= 可覆盖，其次用上传时存的 lang
          const 查询语言 = 解析高亮语言(地址.searchParams.get('lang') || '');
          const 扩展名语言 = 解析.扩展名 ? 扩展名推断语言(解析.扩展名) : (解析.文件名 ? 扩展名推断语言('.' + 解析.文件名.split('.').pop()) : '');
          const 有效语言 = 查询语言 || 扩展名语言 || 记录.highlightLanguage || 记录.lang || '';
          const 规范地址 = 根地址 + '/d/' + 解析.短链 + (解析.扩展名 || '');
          if (是否HEAD) return new Response(null, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return new Response(外壳页('查看内容', env, '查看', 解析.短链, '', { lang: 有效语言, canonical: 规范地址 }), { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        default: {
          // 无 role、/raw/、以及 e 等其它单字母 role：全部按原文 raw 处理
          return await 处理原文(request, env, 记录, 解析, 地址, 是否HEAD);
        }
      }
    } catch (错误) {
      console.error(错误 && 错误.stack ? 错误.stack : 错误);
      if (错误 && 错误.status) return 返回错误(错误.message, 错误.status);
      return 返回错误('服务器出错：' + (错误 && 错误.message ? 错误.message : '未知错误'), 500);
    }
}

// ---------- Worker 入口：静态分流 + 后端 ----------
// ---------- 前端静态文件：嵌在本文件里，不依赖 [assets]，贴到控制台就能用 ----------
// 只有这里列出的文件才走静态直出；GET/HEAD 才放行静态，POST / 等其它方法一律走后端。
const 静态文件内容 = {
  "/index.html": { 类型: "text/html; charset=utf-8", 内容: "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>AiMiの上传</title>\n<link rel=\"stylesheet\" href=\"/style.css?v=2\">\n</head>\n<body>\n<div class=\"wrap\">\n<h1>AiMiの上传</h1>\n<p class=\"sub\">粘贴文本或上传文件，生成一个短链接分享给别人。内容只作临时分享，最长保留 90 天，到期自动删除。</p>\n<div class=\"card\">\n<form id=\"表单\">\n<label for=\"内容\">文本内容</label>\n<textarea id=\"内容\" name=\"内容\" placeholder=\"在这里粘贴文字、代码……也可以直接把文件拖到下方区域\"></textarea>\n<div class=\"拖放区\" id=\"拖放区\">把文件拖到这里，或 <input type=\"file\" id=\"文件\">（单个文件最大 10MB）</div>\n<div class=\"row\">\n<div><label for=\"自定义\">自定义短链（可选）</label>\n<input type=\"text\" id=\"自定义\" placeholder=\"4 到 32 位字母、数字、下划线或连字符\"></div>\n<div><label for=\"过期\">过期时间</label>\n<select id=\"过期\">\n<option value=\"600\">10 分钟</option>\n<option value=\"3600\">1 小时</option>\n<option value=\"86400\">1 天</option>\n<option value=\"604800\" selected>7 天</option>\n<option value=\"2592000\">30 天</option>\n<option value=\"7776000\">90 天</option>\n<option value=\"custom\">自定义…</option>\n</select>\n<div id=\"自定义过期\" style=\"display:none;margin-top:8px\">\n<div class=\"row\"><div><input type=\"number\" id=\"自定义数值\" min=\"1\" step=\"any\" placeholder=\"数字\"></div>\n<div><select id=\"自定义单位\"><option value=\"60\">分钟</option><option value=\"3600\">小时</option><option value=\"86400\" selected>天</option></select></div></div>\n<p class=\"提示\">最少 1 分钟，最长 90 天。</p></div></div>\n</div>\n<div class=\"row\">\n<div><label for=\"访问密码\">访问密码（可选）</label>\n<input type=\"password\" id=\"访问密码\" placeholder=\"设置后，别人打开链接要先输入密码\"></div>\n<div><label for=\"管理密码\">管理密码（可选）</label>\n<input type=\"password\" id=\"管理密码\" placeholder=\"不填则自动生成，用于更新和删除\"></div>\n</div>\n<div class=\"row\">\n<div><label for=\"高亮语言\">高亮语言（可选）</label>\n<select id=\"高亮语言\">\n<option value=\"\" selected>自动</option>\n<option value=\"plaintext\">纯文本</option>\n<option value=\"markdown\">Markdown</option>\n<option value=\"javascript\">JavaScript</option>\n<option value=\"typescript\">TypeScript</option>\n<option value=\"python\">Python</option>\n<option value=\"rust\">Rust</option>\n<option value=\"go\">Go</option>\n<option value=\"java\">Java</option>\n<option value=\"c\">C</option>\n<option value=\"cpp\">C++</option>\n<option value=\"csharp\">C#</option>\n<option value=\"json\">JSON</option>\n<option value=\"html\">HTML</option>\n<option value=\"css\">CSS</option>\n<option value=\"sql\">SQL</option>\n<option value=\"bash\">Bash</option>\n<option value=\"yaml\">YAML</option>\n<option value=\"xml\">XML</option>\n</select></div>\n<div><p class=\"提示\" style=\"margin:12px 0 0\">语言会存下来，查看页按它高亮，原文地址会带 X-PB-Highlight-Language 头。</p></div>\n</div>\n<label><input type=\"checkbox\" id=\"跳转\"> 链接跳转模式：内容是单个网址时，打开短链直接跳转到该网址（当短链用）</label>\n<p><button type=\"submit\">生成短链接</button></p>\n<p class=\"提示\">也可以用命令行创建，见首页底部的接口说明。</p>\n</form>\n<div id=\"结果\"></div>\n</div>\n<div class=\"card\">\n<h2 style=\"font-size:16px;margin:0 0 8px\">接口说明</h2>\n<p class=\"提示\">上传：curl -F c='你好' 本站地址 ｜ curl -F c=@文件 本站地址<br>\n参数：c 为内容（必填），e 为过期如 7d / 10m，n 为自定义短链，s 为管理密码，p=1 为私密长短链。<br>\n读取原文：打开 /短链；查看页：/d/短链；渲染文章：/a/短链；跳转：/u/短链；元数据：/m/短链。</p>\n</div>\n</div>\n<script src=\"/app.js?v=3\"></script>\n</body>\n</html>\n" },
  "/app.js": { 类型: "text/javascript; charset=utf-8", 内容: "// 首页逻辑：表单提交、拖放上传、创建后显示访问链接与管理链接\nvar 拖放区 = document.getElementById('拖放区');\nvar 文件框 = document.getElementById('文件');\nvar 结果区 = document.getElementById('结果');\n\n拖放区.addEventListener('dragover', function (e) { e.preventDefault(); 拖放区.classList.add('激活'); });\n拖放区.addEventListener('dragleave', function () { 拖放区.classList.remove('激活'); });\n拖放区.addEventListener('drop', function (e) {\n  e.preventDefault(); 拖放区.classList.remove('激活');\n  if (e.dataTransfer.files.length) {\n    文件框.files = e.dataTransfer.files;\n    document.getElementById('内容').value = '已选择文件：' + e.dataTransfer.files[0].name;\n  }\n});\n\ndocument.getElementById('过期').addEventListener('change', function () {\n  document.getElementById('自定义过期').style.display = this.value === 'custom' ? 'block' : 'none';\n});\n\ndocument.getElementById('表单').addEventListener('submit', async function (e) {\n  e.preventDefault();\n  结果区.innerHTML = '<p class=\"提示\">正在上传……</p>';\n  var 数据 = new FormData();\n  var 文件 = 文件框.files[0];\n  if (文件) { 数据.append('c', 文件, 文件.name); }\n  else { 数据.append('c', document.getElementById('内容').value); }\n  var 过期选择 = document.getElementById('过期');\n  var 过期秒数;\n  if (过期选择.value === 'custom') {\n    var 数值 = parseFloat(document.getElementById('自定义数值').value);\n    var 单位 = parseInt(document.getElementById('自定义单位').value, 10);\n    if (!数值 || 数值 <= 0) { 结果区.innerHTML = '<div class=\"错误\">自定义过期时间请填一个大于 0 的数字</div>'; return; }\n    过期秒数 = Math.floor(数值 * 单位);\n    if (过期秒数 < 60) { 结果区.innerHTML = '<div class=\"错误\">过期时间最少 1 分钟</div>'; return; }\n    if (过期秒数 > 7776000) { 结果区.innerHTML = '<div class=\"错误\">过期时间最长 90 天</div>'; return; }\n  } else {\n    过期秒数 = parseInt(过期选择.value, 10);\n  }\n  数据.append('e', String(过期秒数));\n  var 自定 = document.getElementById('自定义').value.trim();\n  if (自定) { 数据.append('n', 自定); }\n  var 访问 = document.getElementById('访问密码').value;\n  if (访问) { 数据.append('password', 访问); }\n  var 管理 = document.getElementById('管理密码').value;\n  if (管理) { 数据.append('s', 管理); }\n  var 语言 = document.getElementById('高亮语言').value;\n  if (语言) { 数据.append('lang', 语言); }\n  if (document.getElementById('跳转').checked) { 数据.append('redirect', '1'); }\n  try {\n    var 响应 = await fetch('/', { method: 'POST', body: 数据 });\n    var 答复 = await 响应.json();\n    if (!响应.ok) { 结果区.innerHTML = '<div class=\"错误\">' + (答复.错误 || '创建失败') + '</div>'; return; }\n    结果区.innerHTML = '<div class=\"成功\">创建成功，链接如下（管理链接只显示这一次，请保存好）</div>'\n      + 链接行('访问链接', 答复.url) + 链接行('管理链接', 答复.manageUrl);\n  } catch (错误) {\n    结果区.innerHTML = '<div class=\"错误\">上传失败：' + 错误.message + '</div>';\n  }\n});\n\nfunction 链接行(名称, 地址) {\n  return '<div class=\"链接行\"><span>' + 名称 + '</span><input type=\"text\" readonly value=\"' + 地址 + '\"><button type=\"button\" onclick=\"复制链接(this)\">复制</button></div>';\n}\n\nfunction 复制链接(按钮) {\n  var 输入 = 按钮.parentElement.querySelector('input');\n  输入.select();\n  if (navigator.clipboard) { navigator.clipboard.writeText(输入.value); }\n  else { document.execCommand('copy'); }\n  按钮.textContent = '已复制';\n}\n" },
  "/view.js": { 类型: "text/javascript; charset=utf-8", 内容: "// 查看页 / 文章页 / 管理页逻辑：按地址栏的短链调 /m/ 元数据接口与原文接口取内容，再渲染。\n// 地址形式：原文 /raw/短链（或 /短链）、显示 /d/短链、文章 /a/短链、\n// 元数据 /m/短链、跳转 /u/短链、管理 /短链:管理密钥；格式切换用 ?format=xxx 写进地址栏方便分享。\n(function () {\n  var 应用 = document.getElementById('应用');\n  var 路径 = window.location.pathname;\n  var 查询 = new URLSearchParams(window.location.search);\n  var 模式 = document.body.dataset.mode || '查看';\n  var 短链 = (document.body.dataset.id || '').replace(/^~/, '');\n  var 提示 = document.body.dataset.提示 || '';\n  var 服务端语言 = document.body.dataset.lang || '';\n  var 管理密钥 = '';\n  var 是文章 = false;\n\n  function 解析地址() {\n    var 待解析 = 短链;\n    if (!待解析) {\n      if (查询.get('id')) { 待解析 = 查询.get('id'); }\n      else {\n        var 段 = 路径.split('/').filter(Boolean);\n        if (段[0] === 'd' || 段[0] === 'a' || 段[0] === 'raw') { 是文章 = 段[0] === 'a'; 待解析 = 段[1] || ''; }\n        else if (段[0]) { 待解析 = 段[0]; }\n      }\n    }\n    if (路径.indexOf('/a/') === 0) { 是文章 = true; }\n    待解析 = (待解析 || '').replace(/^~/, '');\n    var 冒号 = 待解析.indexOf(':');\n    if (冒号 >= 0) { 管理密钥 = 待解析.slice(冒号 + 1); 待解析 = 待解析.slice(0, 冒号); }\n    短链 = 待解析;\n  }\n  解析地址();\n  if (模式 === '管理') { 管理密钥 = 管理密钥 || (路径.split(':')[1] || ''); }\n\n  function 转义(文本) {\n    return String(文本 == null ? '' : 文本).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');\n  }\n  function 密码参数(分隔符) {\n    var 密码 = 查询.get('pwd') || 查询.get('password') || '';\n    return 密码 ? (分隔符 || '?') + 'pwd=' + encodeURIComponent(密码) : '';\n  }\n  function 显示不存在() {\n    应用.innerHTML = '<h1>内容不存在或已过期</h1><p class=\"sub\">链接可能输错了，或者内容到期已被自动删除。</p><p><a href=\"/\">返回首页，重新创建</a></p>';\n  }\n  function 显示密码表单(错误提示) {\n    应用.innerHTML = '<h1>需要访问密码</h1><p class=\"sub\">这条内容设置了访问密码，请输入密码后查看。</p>'\n      + (错误提示 ? '<div class=\"错误\">' + 转义(错误提示) + '</div>' : '')\n      + '<div class=\"card\"><label for=\"密码\">访问密码</label><input type=\"password\" id=\"密码\">'\n      + '<p><button type=\"button\" id=\"密码按钮\">查看</button></p></div><p><a href=\"/\">返回首页</a></p>';\n    document.getElementById('密码按钮').onclick = function () {\n      var 密码 = document.getElementById('密码').value;\n      if (!密码) { alert('请先输入访问密码'); return; }\n      window.location.search = '?pwd=' + encodeURIComponent(密码);\n    };\n  }\n\n  var 元数据 = null;\n  var 原文 = null;\n  var 当前格式 = '';\n  var 可用格式 = [];\n\n  function 文件扩展名() {\n    var 名 = 元数据.文件名 || '';\n    var 点 = 名.lastIndexOf('.');\n    return 点 >= 0 ? 名.slice(点 + 1).toLowerCase() : '';\n  }\n  function 有效语言() {\n    var 查询语言 = (查询.get('lang') || '').trim().toLowerCase();\n    if (查询语言) return 查询语言;\n    if (服务端语言) return 服务端语言;\n    if (元数据 && (元数据.highlightLanguage || 元数据.lang)) return 元数据.highlightLanguage || 元数据.lang;\n    var 映射 = { js: 'javascript', ts: 'typescript', py: 'python', rs: 'rust', md: 'markdown', json: 'json', html: 'html', css: 'css', go: 'go', java: 'java', sql: 'sql', sh: 'bash', yaml: 'yaml', yml: 'yaml', xml: 'xml', c: 'c', cpp: 'cpp', txt: 'plaintext' };\n    return 映射[文件扩展名()] || '';\n  }\n  function 内容种类() {\n    var 扩展名 = 文件扩展名();\n    if (/^(png|jpe?g|gif|webp|avif|bmp)$/.test(扩展名)) return '图片';\n    if (/^(mp3|wav|ogg|m4a)$/.test(扩展名)) return '音频';\n    if (/^(mp4|webm|mov)$/.test(扩展名)) return '视频';\n    if (扩展名 === 'pdf') return 'PDF';\n    if (扩展名 === 'svg') return '图片';\n    return '文本';\n  }\n  function 是媒体() {\n    var 种类 = 内容种类();\n    return 种类 === '图片' || 种类 === '音频' || 种类 === '视频' || 种类 === 'PDF';\n  }\n  function 是Markdown() {\n    return 有效语言() === 'markdown' || 文件扩展名() === 'md' || 文件扩展名() === 'markdown';\n  }\n\n  function 计算可用格式() {\n    if (元数据.类型 === '文件' && 原文 === null && !是媒体()) return ['raw'];\n    if (是媒体()) return ['media', 'raw'];\n    var 列表 = [];\n    if (是Markdown()) 列表.push('markdown');\n    列表.push('text', 'code', 'raw');\n    return 列表;\n  }\n  function 格式名(格式) {\n    return { text: '纯文本', code: '代码高亮', markdown: 'Markdown 渲染', media: '预览', raw: '原文' }[格式] || 格式;\n  }\n\n  async function 主流程() {\n    if (模式 === '不存在' || !短链) { 显示不存在(); return; }\n    if (模式 === '密码') { 显示密码表单(提示); return; }\n    var 元响应 = await fetch('/m/' + 短链 + 密码参数());\n    if (元响应.status === 404) { 显示不存在(); return; }\n    if (元响应.status === 401) { 显示密码表单('访问密码错误，请重试'); return; }\n    if (!元响应.ok) { 应用.innerHTML = '<div class=\"错误\">加载失败，请稍后重试</div>'; return; }\n    元数据 = await 元响应.json();\n    var 是文件 = 元数据.类型 === '文件';\n    var 是文本文件 = 是文件 && (/text|json|javascript|css|html|markdown/.test(元数据.文件名 || '') || (元数据.文件名 || '').match(/\\.(txt|md|json|js|ts|css|html|xml|csv|log)$/i));\n    if (!是媒体() && (!是文件 || 是文本文件 || 元数据.类型 === '文本' || 元数据.类型 === '链接')) {\n      try {\n        var 原响应 = await fetch('/raw/' + 短链 + 密码参数());\n        if (原响应.ok) { 原文 = await 原响应.text(); }\n      } catch (e) { 原文 = null; }\n    }\n    可用格式 = 计算可用格式();\n    var 请求格式 = (查询.get('format') || '').trim();\n    if (请求格式 && 可用格式.indexOf(请求格式) >= 0) { 当前格式 = 请求格式; }\n    else if (是文章 || 模式 === '文章') { 当前格式 = 'markdown'; }\n    else if (是媒体()) { 当前格式 = 'media'; }\n    else if (有效语言()) { 当前格式 = 'code'; }\n    else { 当前格式 = 'text'; }\n    if (可用格式.indexOf(当前格式) < 0) { 当前格式 = 可用格式[0]; }\n    渲染();\n  }\n\n  function 切换格式(格式) {\n    if (可用格式.indexOf(格式) < 0) return;\n    if (格式 === 'raw') { window.open('/raw/' + 短链 + 密码参数(), '_blank'); return; }\n    当前格式 = 格式;\n    var 新查询 = new URLSearchParams(window.location.search);\n    新查询.set('format', 格式);\n    try { window.history.replaceState(null, '', window.location.pathname + '?' + 新查询.toString()); } catch (e) {}\n    渲染内容区();\n    刷新格式按钮();\n  }\n\n  function 格式切换栏() {\n    var html = '<div class=\"格式切换\">';\n    可用格式.forEach(function (格式) {\n      if (格式 === 'raw') {\n        html += '<a class=\"格式按钮\" href=\"/raw/' + 短链 + 密码参数() + '\">原文</a>';\n      } else {\n        html += '<button type=\"button\" class=\"格式按钮' + (格式 === 当前格式 ? ' 选中' : '') + '\" data-format=\"' + 格式 + '\">' + 格式名(格式) + '</button>';\n      }\n    });\n    html += '<a class=\"格式按钮\" href=\"/' + 短链 + '?a' + (密码参数() ? '&pwd=' + encodeURIComponent(查询.get('pwd') || 查询.get('password') || '') : '') + '\">下载</a>';\n    html += '</div>';\n    return html;\n  }\n  function 刷新格式按钮() {\n    var 按钮们 = 应用.querySelectorAll('.格式按钮[data-format]');\n    for (var i = 0; i < 按钮们.length; i++) {\n      if (按钮们[i].dataset.format === 当前格式) 按钮们[i].classList.add('选中');\n      else 按钮们[i].classList.remove('选中');\n    }\n  }\n\n  function 渲染内容区() {\n    var 区 = document.getElementById('内容区');\n    if (!区) return;\n    var 语言 = 有效语言();\n    if (当前格式 === 'media') {\n      var 地址 = '/raw/' + 短链 + 密码参数();\n      var 种类 = 内容种类();\n      if (种类 === '图片') 区.innerHTML = '<img class=\"媒体预览\" src=\"' + 地址 + '\" alt=\"' + 转义(元数据.文件名 || 短链) + '\">';\n      else if (种类 === '音频') 区.innerHTML = '<audio class=\"媒体预览\" controls src=\"' + 地址 + '\"></audio>';\n      else if (种类 === '视频') 区.innerHTML = '<video class=\"媒体预览\" controls src=\"' + 地址 + '\"></video>';\n      else if (种类 === 'PDF') 区.innerHTML = '<iframe class=\"媒体预览框\" src=\"' + 地址 + '\"></iframe>';\n      return;\n    }\n    if (原文 === null) {\n      区.innerHTML = '<p>这是一个文件，点击下载查看。</p>';\n      return;\n    }\n    if (原文.length > 500000) {\n      区.innerHTML = '<p>内容较大，请用原文或下载查看。</p>';\n      return;\n    }\n    if (当前格式 === 'markdown') {\n      if (window.marked) {\n        try { 区.innerHTML = '<div class=\"markdown正文\">' + marked.parse(原文) + '</div>'; return; } catch (e) {}\n      }\n      区.innerHTML = '<pre>' + 转义(原文) + '</pre>';\n      return;\n    }\n    if (当前格式 === 'code') {\n      区.innerHTML = '<pre id=\"内容块\"><code id=\"代码块\"' + (语言 ? ' class=\"language-' + 转义(语言) + '\"' : '') + '>' + 转义(原文) + '</code></pre>';\n      try {\n        if (window.hljs) {\n          var 块 = document.getElementById('代码块');\n          if (块) { hljs.highlightElement(块); }\n        }\n      } catch (e) {}\n      return;\n    }\n    区.innerHTML = '<pre id=\"内容块\">' + 转义(原文) + '</pre>';\n  }\n\n  function 渲染() {\n    var 标题 = 元数据.文件名 || ('内容 ' + 短链);\n    var 工具栏 = '<div class=\"工具栏\">'\n      + '<button type=\"button\" onclick=\"复制内容()\">复制内容</button>'\n      + '<a href=\"/d/' + 短链 + '\"><button type=\"button\" class=\"次要\">显示页</button></a>'\n      + '<a href=\"/a/' + 短链 + '\"><button type=\"button\" class=\"次要\">渲染文章</button></a>'\n      + (元数据.类型 === '链接' ? '<a href=\"/u/' + 短链 + '\"><button type=\"button\" class=\"次要\">打开跳转链接</button></a>' : '')\n      + (管理密钥 ? '<button type=\"button\" class=\"危险\" onclick=\"删除内容()\">删除</button>' : '')\n      + '</div>';\n    var 管理区 = '';\n    if (模式 === '管理' && 管理密钥) {\n      管理区 = '<div class=\"card\"><h2 style=\"font-size:16px;margin:0 0 8px\">管理这条内容</h2>'\n        + '<label for=\"新内容\">更新内容（会替换原内容，过期时间重新计算）</label><textarea id=\"新内容\" placeholder=\"输入新内容\"></textarea>'\n        + '<div class=\"row\"><div><label for=\"新过期\">新的过期时间</label><select id=\"新过期\">'\n        + '<option value=\"600\">10 分钟</option><option value=\"3600\">1 小时</option><option value=\"86400\">1 天</option>'\n        + '<option value=\"604800\" selected>7 天</option><option value=\"2592000\">30 天</option><option value=\"7776000\">90 天</option>'\n        + '</select></div></div>'\n        + '<p><button type=\"button\" onclick=\"更新内容()\">保存更新</button>　<button type=\"button\" class=\"危险\" onclick=\"删除内容()\">删除这条内容</button></p>'\n        + '<p class=\"提示\">管理链接请妥善保存，丢失后无法找回，只能等内容过期。</p></div>';\n    }\n    应用.innerHTML = '<h1>' + 转义(标题) + '</h1>'\n      + '<p class=\"元数据\">大小：<b>' + 转义(元数据.大小) + ' 字节</b>　创建时间：<b>' + 转义(元数据.创建时间) + '</b>　过期时间：<b>' + 转义(元数据.过期时间) + '</b>'\n      + (元数据.highlightLanguage ? '　语言：<b>' + 转义(元数据.highlightLanguage) + '</b>' : '')\n      + (元数据.类型 === '链接' ? '　类型：<b>链接跳转</b>' : '') + '</p>'\n      + 工具栏 + 格式切换栏()\n      + '<div id=\"内容区\"></div>'\n      + 管理区\n      + '<p><a href=\"/\">返回首页</a></p>';\n    var 按钮们 = 应用.querySelectorAll('.格式按钮[data-format]');\n    for (var i = 0; i < 按钮们.length; i++) {\n      (function (按钮) {\n        按钮.onclick = function () { 切换格式(按钮.dataset.format); };\n      })(按钮们[i]);\n    }\n    渲染内容区();\n  }\n\n  window.复制内容 = function () {\n    if (原文 === null) { alert('这是文件，请下载查看'); return; }\n    if (navigator.clipboard) { navigator.clipboard.writeText(原文).then(function () { alert('已复制'); }); }\n    else {\n      var 临 = document.createElement('textarea'); 临.value = 原文;\n      document.body.appendChild(临); 临.select(); document.execCommand('copy'); 临.remove(); alert('已复制');\n    }\n  };\n  window.删除内容 = function () {\n    if (!confirm('确定要删除这条内容吗？删除后无法恢复。')) { return; }\n    fetch('/' + 短链 + ':' + 管理密钥, { method: 'DELETE' }).then(function (r) { return r.json(); }).then(function (d) {\n      if (d.成功) { alert('已删除'); window.location.href = '/'; } else { alert(d.错误 || '删除失败'); }\n    });\n  };\n  window.更新内容 = function () {\n    var 内容 = document.getElementById('新内容').value;\n    if (!内容) { alert('请先输入新内容'); return; }\n    var 数据 = new FormData();\n    数据.append('c', 内容);\n    数据.append('e', document.getElementById('新过期').value);\n    fetch('/' + 短链 + ':' + 管理密钥, { method: 'PUT', body: 数据 }).then(function (r) { return r.json(); }).then(function (d) {\n      if (d.成功) { alert('已更新'); window.location.reload(); } else { alert(d.错误 || '更新失败'); }\n    });\n  };\n\n  主流程();\n})();\n" },
  "/style.css": { 类型: "text/css; charset=utf-8", 内容: "*{box-sizing:border-box}\nbody{margin:0;font-family:-apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Microsoft YaHei\",sans-serif;background:#0f172a;color:#e2e8f0;line-height:1.6}\na{color:#7dd3fc}\n.wrap{max-width:860px;margin:0 auto;padding:28px 16px 60px}\nh1{font-size:26px;margin:0 0 4px}\n.sub{color:#94a3b8;margin:0 0 20px}\n.card{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:18px;margin-bottom:16px}\ntextarea{width:100%;min-height:260px;background:#0f172a;color:#e2e8f0;border:1px solid #475569;border-radius:8px;padding:12px;font-size:14px;font-family:ui-monospace,Menlo,Consolas,monospace;resize:vertical}\ninput[type=text],input[type=password],select{width:100%;background:#0f172a;color:#e2e8f0;border:1px solid #475569;border-radius:8px;padding:9px 10px;font-size:14px}\nlabel{display:block;font-size:13px;color:#cbd5e1;margin:12px 0 4px}\n.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}\nbutton{background:#0284c7;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:15px;cursor:pointer}\nbutton.次要{background:#334155}\nbutton.危险{background:#b91c1c}\nbutton:hover{opacity:.9}\n.提示{color:#94a3b8;font-size:13px}\n.错误{color:#fca5a5;background:#450a0a;border:1px solid #7f1d1d;border-radius:8px;padding:10px 12px;margin:12px 0}\n.成功{color:#86efac;background:#052e16;border:1px solid #166534;border-radius:8px;padding:10px 12px;margin:12px 0}\npre{white-space:pre-wrap;word-break:break-all;background:#0f172a;border:1px solid #334155;border-radius:8px;padding:14px;font-size:13px;overflow:auto}\n.链接行{display:flex;gap:8px;align-items:center;margin:8px 0}\n.链接行 input{flex:1}\n.工具栏{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}\n.格式切换{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 14px}\n.格式按钮{background:#1e293b;color:#cbd5e1;border:1px solid #475569;border-radius:8px;padding:7px 14px;font-size:14px;cursor:pointer;text-decoration:none}\n.格式按钮:hover{border-color:#0284c7;color:#e2e8f0}\n.格式按钮.选中{background:#0284c7;color:#fff;border-color:#0284c7}\n.媒体预览{max-width:100%;border:1px solid #334155;border-radius:8px}\n.媒体预览框{width:100%;min-height:560px;border:1px solid #334155;border-radius:8px;background:#fff}\n.markdown正文{background:#0f172a;border:1px solid #334155;border-radius:8px;padding:14px}\n.markdown正文 img{max-width:100%}\n.拖放区{border:2px dashed #475569;border-radius:8px;padding:16px;text-align:center;color:#94a3b8;margin-top:12px}\n.拖放区.激活{border-color:#0284c7;color:#7dd3fc}\n.元数据{color:#94a3b8;font-size:13px}\n.元数据 b{color:#e2e8f0}\n@media(max-width:640px){.row{grid-template-columns:1fr}}\n" },
};

export default {
  async fetch(request, env, ctx) {
    const 路径 = new URL(request.url).pathname;
    const 方法 = request.method.toUpperCase();
    const 静态 = 静态文件内容[路径 === '/' ? '/index.html' : 路径];
    if (静态 && (方法 === 'GET' || 方法 === 'HEAD')) {
      const 头 = {
        'content-type': 静态.类型,
        'cache-control': 'public, max-age=3600',
        'content-length': String(new TextEncoder().encode(静态.内容).byteLength),
      };
      return new Response(方法 === 'HEAD' ? null : 静态.内容, { headers: 头 });
    }
    return 处理请求(request, env);
  },
};

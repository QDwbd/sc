// 粘贴板 —— Cloudflare Pages Functions 共享核心（原创，未引用任何第三方粘贴板代码）
// 入口在 functions/[[path]].js，调用这里的 处理请求(request, env)。
// 存储：Workers KV（绑定名 PB，存小文本与元数据）+ R2（绑定名 FILES，存大文件/二进制），从 env 取。
// 前端在 public/（index.html / view.html / app.js / view.js / style.css），本文件只返回薄外壳，不塞前端逻辑。

// ---------- 常量 ----------
const 过期选项 = [
  { 秒数: 600, 名称: '10 分钟' },
  { 秒数: 3600, 名称: '1 小时' },
  { 秒数: 86400, 名称: '1 天' },
  { 秒数: 604800, 名称: '7 天' },
  { 秒数: 2592000, 名称: '30 天' },
  { 秒数: 7776000, 名称: '90 天' },
];
const 默认过期秒数 = 604800; // 7 天
const 文本存入键值上限 = 1024 * 1024; // 1MB，文本超过此值走 R2
const 单次上传上限 = 10 * 1024 * 1024; // 10MB
const 自动短链长度 = 6;
const 自定义短链规则 = /^[A-Za-z0-9_-]{4,32}$/;
const 短链字符表 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const 管理密钥字符表 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const 允许的文本类型 = ['text/plain', 'text/markdown', 'text/html', 'text/css', 'text/javascript', 'application/json'];

// ---------- 小工具 ----------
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
  // 兼容两种写法：下拉框的纯秒数（600 / 86400），以及上游风格的 10m / 1h / 7d / 90d；
  // 不填用默认 7 天，超过 90 天按 90 天算。
  if (输入 === undefined || 输入 === null || 输入 === '') return 默认过期秒数;
  const 文本 = String(输入).trim().toLowerCase();
  const 匹配 = 文本.match(/^(\d+(?:\.\d+)?)\s*([smhd])?$/);
  if (!匹配) return 默认过期秒数;
  const 数值 = parseFloat(匹配[1]);
  const 单位 = 匹配[2] || 's';
  const 倍数 = { s: 1, m: 60, h: 3600, d: 86400 }[单位];
  return Math.min(7776000, Math.max(60, Math.floor(数值 * 倍数)));
}

function 二进制转Base64(缓冲) {
  const 字节 = new Uint8Array(缓冲);
  let 二进制串 = '';
  for (let 偏移 = 0; 偏移 < 字节.length; 偏移 += 8192) {
    二进制串 += String.fromCharCode(...字节.subarray(偏移, 偏移 + 8192));
  }
  return btoa(二进制串);
}

function 是合法网址(文本) {
  try {
    const 地址 = new URL(String(文本).trim());
    return 地址.protocol === 'http:' || 地址.protocol === 'https:';
  } catch { return false; }
}

function 格式化大小(字节数) {
  if (字节数 < 1024) return 字节数 + ' 字节';
  if (字节数 < 1024 * 1024) return (字节数 / 1024).toFixed(1) + ' KB';
  return (字节数 / 1024 / 1024).toFixed(2) + ' MB';
}

function 格式化时间(时间戳) {
  return new Date(时间戳).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function 站点标题(env) {
  return (env.SITE_TITLE || '粘贴板').toString();
}

function 基础地址(request, env) {
  if (env.DEPLOY_URL) return String(env.DEPLOY_URL).replace(/\/$/, '');
  return new URL(request.url).origin;
}

// ---------- 存储层：KV 存元数据，R2 存大内容 ----------
// KV 记录（键：paste:<短链>）：
// { 短链, 类型, 内容, 存储位置, 文件名, 文件类型, 大小, 创建时间, 过期时间,
//   过期秒数, 密码哈希, 管理密钥哈希, 是否跳转 }
// 类型：文本 / 文件 / 链接；存储位置：键值 / 对象存储；内容为空时去 R2 取。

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

async function 删除记录(env, 记录) {
  await env.PB.delete('paste:' + 记录.短链);
  if (记录.存储位置 === '对象存储' && 记录.对象键 && env.FILES) {
    await env.FILES.delete(记录.对象键).catch(() => {});
  }
}

async function 读取内容(env, 记录) {
  if (记录.存储位置 === '对象存储') {
    const 对象 = await env.FILES.get(记录.对象键);
    if (!对象) return null;
    return await 对象.arrayBuffer();
  }
  if (记录.类型 === '文件') {
    // 小文件以 base64 形式存在 KV 里
    const 二进制 = Uint8Array.from(atob(记录.内容), (字符) => 字符.charCodeAt(0));
    return 二进制.buffer;
  }
  return 记录.内容 ?? '';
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

// ---------- 页面外壳（薄壳：只给标题/模式/短链，真正的界面在 public/view.html + public/view.js 里） ----------
function 外壳页(标题, 环境, 模式, 短链, 提示) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + 转义网页字符(标题) + ' - ' + 转义网页字符(站点标题(环境)) + '</title>'
    + '<link rel="stylesheet" href="/style.css"></head>'
    + '<body data-mode="' + 转义网页字符(模式) + '" data-id="' + 转义网页字符(短链 || '') + '" data-提示="' + 转义网页字符(提示 || '') + '">'
    + '<div class="wrap"><div id="应用"><p class="提示">正在加载……</p></div></div>'
    + '<script src="/view.js"></script></body></html>';
}

// ---------- 创建：同时兼容网页表单、JSON 与上游风格的表单字段 ----------
// 表单字段（与上游对齐）：c=内容，e=过期（7d / 10m / 秒数），s=管理密码，n=自定义短链，p=私密长短链
// 本站扩展：password=访问密码，redirect=1 为链接跳转；JSON 字段：content / custom / expiry / password / redirect
async function 读取创建输入(request) {
  const 类型 = (request.headers.get('content-type') || '').toLowerCase();
  const 查询 = new URL(request.url).searchParams;
  const 输入 = { 文本: null, 数据: null, 文件名: '', 文件类型: 'text/plain', 过期输入: '', 自定义: '', 管理密码: '', 访问密码: '', 是否跳转: false, 是否私密: false };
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
    输入.是否跳转 = 取值(表单, 'redirect', '跳转') === '1' || 取值(表单, 'redirect') === 'true';
    输入.是否私密 = 表单.has('p') || 取值(表单, 'private') === '1';
  } else {
    输入.文本 = await request.text();
    输入.过期输入 = 查询.get('e') || '';
    输入.自定义 = (查询.get('n') || '').replace(/^~/, '');
    输入.管理密码 = 查询.get('s') || '';
    输入.访问密码 = 查询.get('password') || '';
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
    url: 根 + '/' + 显示短链,
    manageUrl: 根 + '/' + 记录.短链 + ':' + 管理密钥,
    expirationSeconds: 记录.过期秒数,
    createdAt: new Date(记录.创建时间).toISOString(),
    expireAt: new Date(记录.过期时间).toISOString(),
    sizeBytes: 记录.大小,
    filename: 记录.文件名 || undefined,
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
    内容: '', 存储位置: '键值', 对象键: '', 文件名: 输入.文件名 || '',
    文件类型: 输入.文件类型 || 'text/plain', 大小: 数据大小,
    创建时间: 现在, 最后修改时间: 现在, 过期时间: 现在 + 过期秒数 * 1000, 过期秒数,
    密码哈希: 输入.访问密码 ? await 求哈希(输入.访问密码) : '',
    管理密钥哈希: await 求哈希(管理密钥), 是否跳转: 输入.是否跳转,
  };
  if ((记录.类型 === '文本' || 记录.类型 === '链接') && 数据大小 <= 文本存入键值上限) {
    记录.内容 = 输入.文本;
  } else if (数据大小 <= 文本存入键值上限) {
    // 小文件一律以 base64 存 KV，读取时再解回二进制，避免纯文本与二进制混淆
    const 待存 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本 || '');
    记录.内容 = 二进制转Base64(待存);
  } else {
    // 大内容优先走 R2；R2 未开通（env.FILES 不存在）时退回 KV 存 base64，
    // 10MB 文件约 13MB，仍在 KV 单值 25MB 上限内，站点可先跑起来。
    const 对象键 = 'paste/' + 短链;
    const 待存 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本);
    if (env.FILES) {
      await env.FILES.put(对象键, 待存, { httpMetadata: { contentType: 记录.文件类型 } });
      记录.存储位置 = '对象存储';
      记录.对象键 = 对象键;
    } else {
      记录.内容 = 二进制转Base64(待存);
    }
  }
  await 保存记录(env, 记录);
  return 返回JSON(创建结果地址(request, env, 记录, 管理密钥, Boolean(输入.自定义)), 201);
}

async function 处理更新(request, env, 记录, 管理密钥) {
  let 输入;
  try { 输入 = await 读取创建输入(request); } catch { return 返回错误('请求内容解析失败', 400); }
  if (!输入.文本 && !输入.数据) return 返回错误('内容不能为空', 400);
  const 数据大小 = 输入.数据 ? 输入.数据.length : new TextEncoder().encode(输入.文本 || '').length;
  if (数据大小 > 单次上传上限) return 返回错误('单个文件最大 10MB', 413);
  const 过期秒数 = 解析过期秒数(输入.过期输入);
  const 现在 = Date.now();
  if (记录.存储位置 === '对象存储' && 记录.对象键 && env.FILES) await env.FILES.delete(记录.对象键).catch(() => {});
  const 是否文本 = 输入.文本 !== null;
  记录.内容 = ''; 记录.存储位置 = '键值'; 记录.对象键 = '';
  记录.大小 = 数据大小; 记录.最后修改时间 = 现在;
  记录.过期秒数 = 过期秒数; 记录.过期时间 = 现在 + 过期秒数 * 1000;
  记录.文件名 = 输入.文件名 || 记录.文件名; 记录.文件类型 = 输入.文件类型 || 记录.文件类型;
  记录.类型 = 输入.是否跳转 ? '链接' : (是否文本 && !输入.文件名 ? '文本' : '文件');
  记录.是否跳转 = 输入.是否跳转;
  if (输入.访问密码) 记录.密码哈希 = await 求哈希(输入.访问密码);
  if ((记录.类型 === '文本' || 记录.类型 === '链接') && 数据大小 <= 文本存入键值上限) 记录.内容 = 输入.文本;
  else if (数据大小 <= 文本存入键值上限) {
    const 待存 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本 || '');
    记录.内容 = 二进制转Base64(待存);
  } else {
    const 对象键 = 'paste/' + 记录.短链;
    const 待存 = 输入.数据 ? 输入.数据 : new TextEncoder().encode(输入.文本);
    if (env.FILES) {
      await env.FILES.put(对象键, 待存, { httpMetadata: { contentType: 记录.文件类型 } });
      记录.存储位置 = '对象存储'; 记录.对象键 = 对象键;
    } else {
      记录.内容 = 二进制转Base64(待存);
    }
  }
  await 保存记录(env, 记录);
  return 返回JSON(创建结果地址(request, env, 记录, 管理密钥, false));
}

// ---------- 读取 ----------
function 从路径取短链与管理密钥(路径段) {
  let 段 = decodeURIComponent(路径段 || '').replace(/^~/, '');
  const 冒号位置 = 段.indexOf(':');
  if (冒号位置 >= 0) return { 短链: 段.slice(0, 冒号位置), 管理密钥: 段.slice(冒号位置 + 1) };
  return { 短链: 段, 管理密钥: '' };
}

async function 取回内容文本(env, 记录) {
  const 内容 = await 读取内容(env, 记录);
  if (内容 === null) return null;
  if (typeof 内容 === 'string') return 内容;
  return new TextDecoder().decode(内容);
}

function 返回原始内容(request, 记录, 内容) {
  const 头 = { 'cache-control': 'no-store' };
  const 是否下载 = new URL(request.url).searchParams.has('download');
  if (是否下载) 头['content-disposition'] = 'attachment; filename="' + (记录.文件名 || 记录.短链).replace(/"/g, '') + '"';
  else if (记录.文件名) 头['content-disposition'] = 'inline; filename="' + 记录.文件名.replace(/"/g, '') + '"';
  if (typeof 内容 === 'string') {
    头['content-type'] = (记录.文件类型 && 记录.文件类型.startsWith('text/')) ? 记录.文件类型 + '; charset=utf-8' : 'text/plain; charset=utf-8';
    return new Response(内容, { status: 200, headers: 头 });
  }
  头['content-type'] = 记录.文件类型 || 'application/octet-stream';
  return new Response(内容, { status: 200, headers: 头 });
}

async function 校验查看密码(request, env, 记录) {
  // 返回：通过 / 需要密码 / 密码错误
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
    类型: 记录.类型, 存储位置: 记录.存储位置, location: 记录.存储位置 === '对象存储' ? 'r2' : 'kv',
  };
}

// ---------- 路由 ----------
export async function 处理请求(request, env) {
    try {
      const 地址 = new URL(request.url);
      const 方法 = request.method.toUpperCase();
      const 路径 = 地址.pathname.replace(/\/+$/, '') || '/';
      const 段 = 路径.split('/').filter(Boolean);

      if (路径 === '/' && 方法 === 'GET') return new Response(null, { status: 302, headers: { location: '/index.html' } });
      if (路径 === '/' && 方法 === 'POST') return await 处理创建(request, env);
      if (路径 === '/api' && 方法 === 'GET') {
        return 返回JSON({ 成功: true, 说明: '粘贴板接口', 创建: 'POST / 或 POST /api/paste（字段 c/e/s/n/p，见中文说明）', 读取: 'GET /短链（原文）/d/短链（查看页）/a/短链（文章）/u/短链（跳转）/m/短链（元数据）', 更新: 'PUT /短链:管理密钥', 删除: 'DELETE /短链:管理密钥' });
      }
      if (路径 === '/api/config' && 方法 === 'GET') {
        return 返回JSON({ 成功: true, 默认过期秒数, 最长过期秒数: 7776000, 单次上传上限字节: 单次上传上限, 文本存入键值上限字节: 文本存入键值上限, 过期选项 });
      }
      if (路径 === '/api/paste' && 方法 === 'POST') return await 处理创建(request, env);

      // /api/paste/<短链>：元数据 / 更新 / 删除（管理密钥放 ?admin= 或 x-admin-key 请求头）
      if (段[0] === 'api' && 段[1] === 'paste' && 段[2]) {
        const { 短链 } = 从路径取短链与管理密钥(段[2]);
        const 记录 = await 读取记录(env, 短链);
        if (!记录) return 返回错误('内容不存在或已过期', 404);
        const 管理密钥 = 地址.searchParams.get('admin') || request.headers.get('x-admin-key') || '';
        if (方法 === 'GET') {
          const 校验 = await 校验查看密码(request, env, 记录);
          if (校验 !== '通过') return 返回错误(校验 === '需要密码' ? '需要访问密码' : '访问密码错误', 401);
          return 返回JSON(元数据对象(记录));
        }
        if (方法 === 'PUT' || 方法 === 'DELETE') {
          if (!(await 检查管理密钥(记录, 管理密钥))) return 返回错误('管理密钥错误', 403);
          if (方法 === 'DELETE') { await 删除记录(env, 记录); return 返回JSON({ 成功: true, 已删除: true }); }
          return await 处理更新(request, env, 记录, 管理密钥);
        }
        return 返回错误('不支持的方法', 405);
      }

      // /d/<短链> 查看页、/a/<短链> 文章页、/u/<短链> 跳转、/m/<短链> 元数据
      if (['d', 'a', 'u', 'm'].includes(段[0]) && 段[1]) {
        const { 短链, 管理密钥: 路径管理密钥 } = 从路径取短链与管理密钥(段[1]);
        const 记录 = await 读取记录(env, 短链);
        if (!记录) {
          if (方法 === 'GET' && (request.headers.get('accept') || '').includes('text/html')) return new Response(外壳页('内容不存在', env, '不存在', 短链), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return 返回错误('内容不存在或已过期', 404);
        }
        const 校验 = await 校验查看密码(request, env, 记录);
        if (校验 !== '通过') {
          if ((request.headers.get('accept') || '').includes('text/html')) return new Response(外壳页('需要访问密码', env, '密码', 短链, 校验 === '密码错误' ? '访问密码错误，请重试' : ''), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return 返回错误(校验 === '需要密码' ? '需要访问密码' : '访问密码错误', 401);
        }
        if (段[0] === 'm') return 返回JSON(元数据对象(记录));
        if (段[0] === 'u') {
          if (记录.类型 !== '链接') return 返回错误('这条内容不是链接跳转类型', 400);
          const 目标 = await 取回内容文本(env, 记录);
          if (!目标 || !是合法网址(目标)) return 返回错误('跳转目标不是合法网址', 400);
          return new Response(null, { status: 302, headers: { location: 目标.trim() } });
        }
        return new Response(外壳页(段[0] === 'a' ? '文章' : '查看内容', env, 段[0] === 'a' ? '文章' : '查看', 短链), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      }

      // /<短链> 与 /<短链>:<管理密钥>：创建后的访问链接、管理页、原文、更新、删除
      if (段.length === 1) {
        const { 短链, 管理密钥: 路径管理密钥 } = 从路径取短链与管理密钥(段[0]);
        if (!/^[A-Za-z0-9_-]{3,32}$/.test(短链)) return 返回错误('短链格式不正确', 400);
        const 记录 = await 读取记录(env, 短链);
        if (!记录) {
          if (方法 === 'GET' && (request.headers.get('accept') || '').includes('text/html')) return new Response(外壳页('内容不存在', env, '不存在', 短链), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return 返回错误('内容不存在或已过期', 404);
        }
        const 管理密钥 = 路径管理密钥 || 地址.searchParams.get('admin') || request.headers.get('x-admin-key') || '';
        if (方法 === 'PUT' || 方法 === 'DELETE') {
          if (!(await 检查管理密钥(记录, 管理密钥))) return 返回错误('管理密钥错误', 403);
          if (方法 === 'DELETE') { await 删除记录(env, 记录); return 返回JSON({ 成功: true, 已删除: true }); }
          return await 处理更新(request, env, 记录, 管理密钥);
        }
        if (方法 !== 'GET') return 返回错误('不支持的方法', 405);
        const 校验 = await 校验查看密码(request, env, 记录);
        if (校验 !== '通过') {
          if ((request.headers.get('accept') || '').includes('text/html')) return new Response(外壳页('需要访问密码', env, '密码', 短链, 校验 === '密码错误' ? '访问密码错误，请重试' : ''), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
          return 返回错误(校验 === '需要密码' ? '需要访问密码' : '访问密码错误', 401);
        }
        // 管理页：带正确管理密钥访问时显示管理外壳，管理操作由 view.js 调接口完成
        if (管理密钥 && (await 检查管理密钥(记录, 管理密钥))) {
          return new Response(外壳页('管理内容', env, '管理', 短链), { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        // 链接类型：?go=1 或 /u/ 才跳转；直接打开显示查看页，避免误跳
        const 内容 = await 读取内容(env, 记录);
        if (内容 === null) return 返回错误('内容读取失败', 500);
        const 想看页面 = 地址.searchParams.has('view') || (request.headers.get('accept') || '').includes('text/html');
        if (想看页面 && !地址.searchParams.has('raw') && !地址.searchParams.has('download')) {
          return new Response(外壳页('查看内容', env, '查看', 短链), { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        return 返回原始内容(request, 记录, 内容);
      }

      return 返回错误('找不到这个地址', 404);
    } catch (错误) {
      console.error(错误 && 错误.stack ? 错误.stack : 错误);
      return 返回错误('服务器出错：' + (错误 && 错误.message ? 错误.message : '未知错误'), 500);
    }
}

# AiMiの上传（QDwbd/sc）

全中文、Cloudflare Worker：粘贴文本或上传文件，生成一个短链接分享给别人；也可以当短链用。灵感和接口形式参考了 shz.al（开源项目 pastebin-worker 的功能清单与接口说明），但**所有代码均为原创从零编写，没有复制该项目的任何源码**。

仓库：https://github.com/QDwbd/sc
线上地址：（迁移到 Workers 后部署时确定，见下文“部署”）

## 项目结构

```
worker.js      后端入口（Cloudflare Worker）：静态分流 + 全部后端逻辑（后端只有这一份代码）
public/
  index.html   首页（创建：粘贴 / 拖文件 / 自定义短链 / 过期 / 密码 / 跳转）
  view.html    查看页外壳（查看 / 文章 / 管理都走这个壳，内容由 view.js 调接口取）
  app.js       首页逻辑
  view.js      查看页 / 文章页 / 管理页逻辑（格式切换：纯文本/代码/Markdown/媒体预览）
  style.css    全站样式
wrangler.toml  Worker 配置：main="worker.js"，[assets] directory="./public"，run_worker_first=true
```

前端与后端是分开的：前端不在后端 JS 字符串里，后端只返回一个薄外壳，界面逻辑都在 `public/` 里。

## 为什么是 Workers（从 Pages 迁过来）

本站原来是 Cloudflare Pages 项目（Advanced Mode，`public/_worker.js` 接管请求），2026-12-05 迁到 Workers，原因只有一个：Pages 开不了 `run_worker_first`。

- Pages 上 `/_worker.js` 默认静态资源优先：`/<短链>.json`、`.txt`、`.js`、`.html`、`.png`、`.css` 等带扩展名的原文地址会被 Pages 静态层先拦截、找不到文件就 SPA 回退到首页（不存在的短链也返回 200 首页），后端根本跑不到；只有 `.md`、`.pdf`、`.xml` 这类扩展名能走到后端。
- Pages 项目的 `wrangler.toml` 不支持 `[assets]` 小节（校验直接报错），Pages API 里也没有这个字段，想开 `run_worker_first` 只能迁到 Workers。
- Workers 的 `wrangler.toml` 里 `[assets]` 配 `directory = "./public"`、`binding = "ASSETS"`、`run_worker_first = true`，Worker 先跑，所有请求（包括带扩展名的原文地址）都走到后端，返回原文或正确的 404 JSON。
- 迁移时后端入口从 `public/_worker.js` 搬到仓库根目录的 `worker.js`（逻辑不变，只改入口与配置），`public/_worker.js`、`public/_routes.json` 和旧的 `functions/` 目录都已删除；`worker.js` 本身不在 `public/` 里，不会被当静态文件传上去，请求 `/worker.js` 会走到后端返回 404 JSON。
- 后端逻辑只改 `worker.js`；`wrangler.toml` 是 Workers 格式（`main = "worker.js"`，构建命令留空，不用构建步骤）。

## 部署（Cloudflare Workers）

### 1. 先建 Telegram 机器人和群组（存内容用）

## 功能

| 功能 | 说明 |
|---|---|
| 粘贴 / 传文件 | 首页粘贴文本，或拖文件到上传区；单个文件最大 10MB |
| 短链接 | 自动生成 6 位短链；可自定义 4–32 位（字母、数字、下划线、连字符），重名会报错；`p=1` 可生成 24 位私密长短链 |
| 过期时间 | 10 分钟、1 小时、1 天、7 天（默认）、30 天、90 天，到期自动删除 |
| 访问密码 | 可选；设置后打开链接要先输入密码，密码只存 SHA-256 哈希，不存明文 |
| 管理链接 | 创建后返回管理链接（`/短链:管理密钥`），凭管理密钥更新或删除内容；管理密钥只在创建时显示一次，请保存好 |
| 链接跳转 | 勾选“链接跳转模式”后，内容是单个网址时，`/u/短链` 会 302 跳到该网址，可当短链用 |
| 查看页 | 文本直接显示，代码用 highlight.js 高亮（CDN 加载失败时仍可看纯文本），可复制、下载、看原文 |
| 高亮语言 | 上传时用 `lang` 字段指定（如 `javascript`、`markdown`），存成 `highlightLanguage`；原文带 `X-PB-Highlight-Language` 头；`/d/短链` 里扩展名决定语言，`?lang=` 可覆盖 |
| 文章渲染 | `/a/短链` 用 marked 把内容渲染成文章（CDN 加载失败时显示纯文本） |
| 原文多格式 | 原文地址直接返回原文（GitHub raw 式），支持 `.<扩展名>`、`/短链/文件名`、`?mime=`、`?a` 下载，见下文“查看格式” |
| 命令行 | 支持 `curl` 创建、读取、更新、删除，见下文 |

## 部署（Cloudflare Workers，Git 直连自动部署）

### 1. 先建 Telegram 机器人和群组（存内容用）

内容存在 Telegram 里，KV 只存元数据。变量名按 tsy/newtu 那套固定，不要改：

1. 在 Telegram 里找 **@BotFather**，发 `/newbot`，按提示起名字，拿到 token（形如 `123456:ABC-DEF...`），这就是 `TG_BOT_TOKEN`。
2. 新建一个群组（可以是只有你和机器人的群），把刚建的机器人加进群组。
3. 在群里发一条消息，然后在浏览器打开 `https://api.telegram.org/bot<TG_BOT_TOKEN>/getUpdates`，在返回的 JSON 里找 `chat.id`（群组 ID，形如 `-100xxxxxxxxxx`），这就是 `TG_CHAT_ID`。
4. token 和群组 ID 都不要写进仓库、不要发给别人；token 只放在 Worker 后台 Secrets 里（`wrangler secret put TG_BOT_TOKEN`，或在控制台里配）。

### 2. 再建 KV（存元数据用）

```bash
npx wrangler kv namespace create PB
```

KV 已建好：`sc-pb`，id `dff3eb51ea094bf09e3e1e95d732d259`，已填进 `wrangler.toml`。不用建 D1，不用开 R2。

### 3. 创建 Worker 并部署（二选一）

**A. Workers Builds（Git 直连自动部署，推荐）：**打开 Cloudflare 控制台 → Workers 和 Pages → 创建 → 连接到 Git → 选仓库 **QDwbd/sc**，分支选主分支；构建命令留空，部署命令 `npx wrangler deploy`。保存后每次推代码都会自动重新部署。

**B. 本地 wrangler deploy：**`wrangler login` 后在仓库根目录跑 `npx wrangler deploy`。`wrangler.toml` 里的 `[vars]`、`[[kv_namespaces]]`、`[assets]` 会随部署一起生效。

Worker 名字是 `sc`（`wrangler.toml` 里的 `name`），部署后地址是 `https://sc.<账号的 workers.dev 子域名>.workers.dev`，具体子域名看控制台。

### 4. 在 Worker 后台绑 KV、配 Telegram 变量

`wrangler.toml` 里的绑定只对本地 wrangler 生效，线上还要手动配一次（用方式 A 部署时，`wrangler.toml` 里的 KV 绑定和 `[vars]` 会随部署生效，但 Secret 必须手动配）：

Dashboard → Workers 和 Pages → `sc` → 设置 → 绑定，添加：

| 变量名 | 类型 | 值 |
|---|---|---|
| `PB` | KV 命名空间 | 上面建好的 sc-pb |

Dashboard → Workers 和 Pages → `sc` → 设置 → 变量，添加：

| 变量名 | 类型 | 值 |
|---|---|---|
| `TG_BOT_TOKEN` | Secret（加密） | @BotFather 拿到的机器人 token |
| `TG_CHAT_ID` | 变量（普通） | 群组 ID，例如 `-100xxxxxxxxxx` |
| `SITE_TITLE` | 变量（可选） | 站点标题，默认“AiMiの上传” |
| `DEPLOY_URL` | 变量（可选） | 部署地址，不填则用当前请求的域名 |

没绑 KV 或没配 `TG_BOT_TOKEN` / `TG_CHAT_ID`，创建会失败（未配置 Telegram，500）；配完重新部署一次即可。

### 5. 绑自定义域名（可选）

Dashboard → Workers 和 Pages → `sc` → 设置 → 域 → 添加自定义域，填你的域名并按提示解析。没域名也可以先用 `https://sc.<子域名>.workers.dev` 访问。

旧的 Pages 项目 `sc-paste`（`https://sc-paste.pages.dev`，上面还绑了一个自定义域名）后续是留着还是删掉，等部署验证通过后再定。

本地想先试一下也可以：`npx wrangler dev`（会用本地的 KV 绑定，需要先在本地配好；创建还要配 `TG_BOT_TOKEN` 和 `TG_CHAT_ID`，不然会报未配置 Telegram）。

## 网址形式

设部署地址为 `https://你的域名`，短链为 `abc123`：

| 地址 | 作用 |
|---|---|
| `/` | 首页（`public/index.html`） |
| `/abc123` | 原文（GitHub raw 式）：浏览器和 curl 都直接返回原文内容本身，不套查看页外壳 |
| `/raw/abc123` | 原文别名，和 `/abc123` 等价，永远返回原文 |
| `/abc123.json`、`/abc123/文件名.json` | 原文，扩展名改 Content-Type（见“查看格式”） |
| `/d/abc123` | 查看页（代码高亮、格式切换、复制/下载/管理入口）；`?lang=` 可覆盖高亮语言 |
| `/a/abc123` | 渲染成文章（Markdown 渲染成 HTML） |
| `/u/abc123` | 跳转到内容里的网址（内容是合法网址才跳，内容超过 2000 字节报 400） |
| `/m/abc123` | 元数据（JSON：大小、创建时间、过期时间、高亮语言等） |
| `/e/abc123` | 没有 `e` 这个角色：单字母 role 里除了 d/a/m/u 外，其它字母一律按原文处理，和 `/abc123` 返回完全一样 |
| `/abc123:管理密钥` | 管理页（更新、删除） |
| `/~自定义短链` | 自定义短链也可以这样访问，与 `/自定义短链` 等价 |

## 查看格式

原文地址（`/<短链>`、`/raw/<短链>`）永远直接返回原文内容本身，不套查看页外壳、不走 JS 渲染，像 GitHub raw 一样。格式按上游 pastebin-worker 的规则：

| 写法 | 作用 |
|---|---|
| `/<短链>` | 原文。Content-Type 优先级：`?mime=` > `.<扩展名>` 的 mime > 上传文件名的 mime > `text/plain;charset=UTF-8` |
| `/<短链>.<扩展名>` | 原文，扩展名改 Content-Type，如 `/abc123.json` 返回 `application/json`，`/abc123.md` 返回 `text/markdown` |
| `/<短链>/<文件名>` | 原文，文件名里的扩展名同样改 Content-Type，如 `/abc123/数据.json` |
| `?mime=<mime>` | 覆盖 Content-Type，如 `?mime=application/json`；格式不对、是文档类型（见下）时一律改成 `text/plain` |
| `?a` 或 `?download=1` | 强制下载（`Content-Disposition: attachment`），否则默认 inline；有文件名时加 `filename*=UTF-8''编码文件名` |
| `?lang=<语言>` | 只在 `/d/` 显示页上有效：覆盖高亮语言；原文地址上 `?lang=` 不改变 Content-Type |
| `/d/<短链>[.<扩展名>]` | 显示页：扩展名决定高亮语言，`?lang=` 可覆盖；页里有格式切换（纯文本 / 代码高亮 / Markdown 渲染 / 图片媒体预览 / 原文 / 下载），切换不刷新页面，`?format=xxx` 写进地址栏方便分享 |
| `/a/<短链>` | 文章页：内容按 Markdown 渲染成 HTML（`lang=markdown` 的内容去这里看渲染文章，原文地址本身仍返回原文） |
| `X-PB-Highlight-Language` | 上传时带 `lang` 字段的，原文响应带这个头，告诉客户端高亮语言 |

安全规则（和上游一致）：

- 文档类型（`text/html`、`text/xml`、`application/xml`、`text/xsl`、所有 `*/*+xml`，SVG 除外）和 m3u 播放列表类型（`audio/x-mpegurl` 等）在原文地址一律改成 `text/plain` 返回，原文地址永远不会渲染成网页（HTML 预览功能已删除）。
- SVG 保持 `image/svg+xml`，`<img>` 里能用；直接打开时同样走沙箱。
- 原文响应一律带 `X-Content-Type-Options: nosniff`；非纯媒体（`image/*`、`audio/*`、`video/*`、`font/*`、`application/pdf` 除外，`+xml` 不算）一律带 `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-modals`，在浏览器里渲染时跑在不透明源里，拿不到本站的 Cookie 和存储。

## Telegram 存储说明

- 流程：创建时把内容（文本和文件一律当文件处理）用 Telegram Bot API `sendDocument` 发到配好的群组，拿到 `file_id` 和 `message_id`；KV（`PB`）只存元数据：短链、`tg_file_id`、`tg_message_id`、文件名、文件类型、大小、创建时间、过期时间、过期秒数、密码哈希、管理密钥哈希、`lang`、是否跳转。KV 用 `expirationTtl` 做过期。
- 读取时：KV 查元数据 → `getFile` 拿 `file_path`（3 次重试，延迟 200/400/800ms，照 tsy 的做法）→ 从 `https://api.telegram.org/file/bot<token>/<file_path>` 流式取回，`Range` 请求头透传，支持断点续传；文本类内容读成文本供 `/a/`、`/d/` 渲染用。
- 删除：删 KV，同时尽力调 `deleteMessage` 删 TG 消息（失败忽略，不阻塞删除返回）。
- 更新：新内容重新 `sendDocument` 上传，拿到新 `file_id` 后更新 KV，旧 TG 消息尽力删除。
- 过期后 TG 里的文件会成孤儿文件：KV 到期自动删，TG 那边删不掉（过期清理不经过本站代码时连 `deleteMessage` 也调不到），但没有 `file_id` 就访问不到，别人也拿不到内容。
- 没配好 `TG_BOT_TOKEN` / `TG_CHAT_ID` 时创建返回 500“未配置 Telegram”；两个变量只从 `env` 取，代码和仓库里不写任何真实 token / 群组 ID。

## 接口说明

### 创建

```bash
# 文本（表单字段与 shz.al 同款：c=内容，e=过期，s=管理密码，n=自定义短链，p=私密，lang=高亮语言）
curl -F c='你好，世界' https://你的域名/
curl -F c='你好' -Fe=7d -Fn=我的短链 -Fs=我的管理密码 https://你的域名/
curl -F c='console.log(1)' -Flang=javascript https://你的域名/

# 文件
curl -F c=@图片.png https://你的域名/

# 从管道输入
echo '你好' | curl --data-binary @- https://你的域名/

# JSON 方式
curl -X POST https://你的域名/api/paste \
  -H 'content-type: application/json' \
  -d '{"content":"你好","custom":"我的短链","expiry":"7d","password":"访问密码","redirect":false,"lang":"markdown"}'
```

过期 `e` 的写法：纯秒数（如 `86400`），或 `10m` / `1h` / `7d` / `90d`；不填默认 7 天，最长 90 天。

创建成功返回 JSON（201）：

```json
{
  "成功": true,
  "url": "https://你的域名/abc123",
  "manageUrl": "https://你的域名/abc123:随机管理密钥",
  "expirationSeconds": 604800,
  "createdAt": "2026-12-05T05:00:00.000Z",
  "expireAt": "2026-12-12T05:00:00.000Z",
  "sizeBytes": 123,
  "location": "TG",
  "highlightLanguage": "markdown"
}
```

自定义短链时 `url` 是 `https://你的域名/~自定义短链`；`manageUrl` 只在创建时返回一次，请保存好。

### 读取

```bash
curl https://你的域名/abc123        # 原文
curl https://你的域名/m/abc123      # 元数据（JSON）
```

有访问密码的内容，读取时要在地址后加 `?pwd=访问密码`，或带请求头 `x-access-password: 访问密码`。

### 更新 / 删除（需要管理密钥）

```bash
# 更新（过期时间从现在重新算）
curl -X PUT -F c='新内容' -Fe=7d https://你的域名/abc123:管理密钥

# 删除
curl -X DELETE https://你的域名/abc123:管理密钥
```

也可以用 `POST /api/paste` 的同款 JSON 字段调用 `PUT /api/paste/abc123?admin=管理密钥`。

## 存储与费用

- 内容存在 Telegram 群组里（见上文“Telegram 存储说明”），KV（绑定名 `PB`）只存元数据，过期用 KV 的 `expirationTtl` 实现，到期自动删元数据；过期后 TG 里的文件会成孤儿文件，没有 `file_id` 就访问不到。
- KV 是唯一的 Cloudflare 存储，不用数据库（不用 D1），不用 R2（R2 不开），不用任何 npm 依赖，不用构建步骤。
- 单个文件最大 10MB；Telegram Bot API 单文件上限是 50MB，本站限 10MB。
- 免费额度大致够个人用：Workers 每天 10 万次请求，KV 每天 10 万次读 / 1000 次写、1GB 存储。流量大了再按 Cloudflare 的用量计费，价格以 Cloudflare 官网为准。

## 安全说明

- 访问密码和管理密钥都只存 SHA-256 哈希，不存明文；管理密钥丢失后无法找回，只能等内容过期。
- 短链只允许字母、数字、下划线、连字符；文件名和文件类型会做校验；单次上传上限 10MB。
- 本站只作临时分享，最长保留 90 天，请勿当网盘或长期存档用；不要上传涉及他人隐私或违法的内容。

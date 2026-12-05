# 粘贴板（QDwbd/sc）

全中文、Cloudflare Pages 项目：粘贴文本或上传文件，生成一个短链接分享给别人；也可以当短链用。灵感和接口形式参考了 shz.al（开源项目 pastebin-worker 的功能清单与接口说明），但**所有代码均为原创从零编写，没有复制该项目的任何源码**。

仓库：https://github.com/QDwbd/sc
线上地址：https://sc-paste.pages.dev

## 项目结构

```
public/
  index.html   首页（创建：粘贴 / 拖文件 / 自定义短链 / 过期 / 密码 / 跳转）
  view.html    查看页外壳（查看 / 文章 / 管理都走这个壳，内容由 view.js 调接口取）
  app.js       首页逻辑
  view.js      查看页 / 文章页 / 管理页逻辑
  style.css    全站样式
functions/
  [[path]].js  Pages Functions 统一入口（静态文件未命中时才进这里）
  _core.js     后端共享核心：创建、读取、更新、删除、跳转、元数据、密码与管理密钥校验
wrangler.toml  Pages 配置：pages_build_output_dir="public"，构建命令留空
```

前端与后端是分开的：前端不在后端 JS 字符串里，后端只返回一个薄外壳，界面逻辑都在 `public/` 里。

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
| 文章渲染 | `/a/短链` 用 marked 把内容渲染成文章（CDN 加载失败时显示纯文本） |
| 命令行 | 支持 `curl` 创建、读取、更新、删除，见下文 |

## 部署（Cloudflare Pages，Git 直连自动部署）

### 1. 先建存储

```bash
npx wrangler kv namespace create PB
npx wrangler r2 bucket create sc-files
```

记下 KV 返回的 id，填到 `wrangler.toml` 里（`[[kv_namespaces]]` 的 `id`），R2 的 `bucket_name` 改成你建好的桶名。

### 2. Pages 里连接 GitHub

1. 打开 Cloudflare 控制台 → Workers 和 Pages → 创建 → Pages → 连接到 Git。
2. 选仓库 **QDwbd/sc**，分支选主分支。
3. 框架预设选“无”或留空；**构建命令留空**，**构建输出目录填 `public`**。
4. 点保存并部署，Pages 会在每次推代码后自动重新部署。

### 3. 在 Pages 后台再绑一次 KV 和 R2

`wrangler.toml` 里的绑定只对本地 wrangler 生效，线上还要手动绑一次：

Dashboard → Pages → `sc` → 设置 → Functions → 绑定，添加：

| 变量名 | 类型 | 值 |
|---|---|---|
| `PB` | KV 命名空间 | 上面建好的 PB |
| `FILES` | R2 存储桶 | 上面建好的 sc-files |

没绑会报找不到绑定，创建会失败；绑完重新部署一次即可。

### 4. 绑自定义域名（可选）

Dashboard → Pages → `sc` → 自定义域 → 设置自定义域，填你的域名并按提示解析。没域名也可以先用 Pages 给的 `*.pages.dev` 地址访问。

本地想先试一下也可以：`npx wrangler pages dev public`（会用本地的 KV/R2 绑定，需要先在本地配好）。

## 网址形式

设部署地址为 `https://你的域名`，短链为 `abc123`：

| 地址 | 作用 |
|---|---|
| `/` | 首页（`public/index.html`） |
| `/abc123` | 浏览器打开是查看页；`curl` 打开是原文；`?raw=1` 强制原文，`?download=1` 下载 |
| `/d/abc123` | 查看页（代码高亮、复制、下载、删除入口） |
| `/a/abc123` | 渲染成文章 |
| `/u/abc123` | 跳转到内容里的网址（仅链接跳转类型） |
| `/m/abc123` | 元数据（JSON：大小、创建时间、过期时间等） |
| `/abc123:管理密钥` | 管理页（更新、删除） |
| `/~自定义短链` | 自定义短链也可以这样访问，与 `/自定义短链` 等价 |

## 接口说明

### 创建

```bash
# 文本（表单字段与 shz.al 同款：c=内容，e=过期，s=管理密码，n=自定义短链，p=私密）
curl -F c='你好，世界' https://你的域名/
curl -F c='你好' -Fe=7d -Fn=我的短链 -Fs=我的管理密码 https://你的域名/

# 文件
curl -F c=@图片.png https://你的域名/

# 从管道输入
echo '你好' | curl --data-binary @- https://你的域名/

# JSON 方式
curl -X POST https://你的域名/api/paste \
  -H 'content-type: application/json' \
  -d '{"content":"你好","custom":"我的短链","expiry":"7d","password":"访问密码","redirect":false}'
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
  "sizeBytes": 123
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

- 小文本（≤1MB）和每条内容的元数据存在 Workers KV（绑定名 `PB`），过期用 KV 的 `expirationTtl` 实现，到期自动删。
- 大内容（>1MB）和二进制文件存在 R2（绑定名 `FILES`），元数据仍放 KV 指过去；删除内容时 R2 里的对象一起删。
- 不用数据库（不用 D1），不用任何 npm 依赖，不用构建步骤。

免费额度大致够个人用：Workers 每天 10 万次请求，KV 每天 10 万次读 / 1000 次写、1GB 存储，R2 每月 10GB 存储。流量大了再按 Cloudflare 的用量计费，价格以 Cloudflare 官网为准。

## 安全说明

- 访问密码和管理密钥都只存 SHA-256 哈希，不存明文；管理密钥丢失后无法找回，只能等内容过期。
- 短链只允许字母、数字、下划线、连字符；文件名和文件类型会做校验；单次上传上限 10MB。
- 本站只作临时分享，最长保留 90 天，请勿当网盘或长期存档用；不要上传涉及他人隐私或违法的内容。

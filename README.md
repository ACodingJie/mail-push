# Mail Push (Cloudflare Workers Edition)

Mail Push 是一个基于 **Cloudflare Workers** 与 **Cloudflare Email Service**（`send_email` Binding）构建的无服务器 Webhook 邮件推送服务，通过 **Workers Static Assets** 同域免费托管前端界面，并内置 **Token 鉴权 + 表单扫描拦截 + Cloudflare 原生 Rate Limiting** 三重保护。

## 默认 Webhook 地址

推荐使用统一的 `/webhook/<YOUR_TOKEN>` 路由（将 `<YOUR_TOKEN>` 替换为你通过 `wrangler secret put WEBHOOK_TOKEN` 设置的短路径密钥）：

```
https://mail-push.example.com/webhook/<YOUR_TOKEN>
```

- `GET /`：访问前端链接生成与在线测试页面
- `POST /webhook/<YOUR_TOKEN>`（或 `POST /<YOUR_TOKEN>`）：统一 Webhook 入口，默认发送到 `DEFAULT_TO`，自动识别以下格式：
  - **企业微信机器人格式**（检测到 `msgtype`）
  - **Discord Webhook 格式**（检测到 `embeds` 或 `username`）
  - **通用 JSON 格式**（支持 `title`/`subject`、`content`/`markdown`/`html`/`text` 或任意 JSON 对象）
  - **纯文本**（直接 POST `text/plain` 字符串）
- 也支持显式格式路由与自定义收件人：
  - `POST /send/<YOUR_TOKEN>`、`POST /discord/<YOUR_TOKEN>`、`POST /push/<YOUR_TOKEN>`
  - `POST /webhook/<YOUR_TOKEN>?to=you@example.com` 或 `POST /webhook/<urlSafeBase64(you@example.com|YOUR_TOKEN)>`
  - `POST /webhook` 配合 `Authorization: Bearer <YOUR_TOKEN>` 或 `X-Webhook-Token: <YOUR_TOKEN>` Header

## 安全与频率限制

- **Token 鉴权（默认开启）**：[wrangler.jsonc](wrangler.jsonc) 默认 `REQUIRE_TOKEN = "true"`，无密钥或错误密钥一律返回 `HTTP 401`。
- **自动拒绝表单探测**：直接拦截 `application/x-www-form-urlencoded` 与 `multipart/form-data`（返回 `HTTP 415`），屏蔽 AndroxGh0st 等公网漏洞扫描器。
- **双层 Cloudflare 原生 Rate Limiting**（单 IP + 全局）：
  - 突发限流（`RATE_LIMIT_BURST`）：每 10 秒最多 **5 次**
  - 持续限流（`RATE_LIMIT_MINUTE`）：每 60 秒最多 **15 次**
  - 超限返回 `HTTP 429 Too Many Requests`（含 `Retry-After` 头）并写入结构化日志。

## 请求示例

```bash
# 1. 最简纯文本推送到默认邮箱
curl -X POST "https://mail-push.example.com/webhook/<YOUR_TOKEN>" \
  -H "Content-Type: text/plain" \
  -d "服务器告警：CPU 使用率超过 90%"

# 2. 企业微信 Markdown 格式（直接发到 /webhook 即可自动识别）
curl -X POST "https://mail-push.example.com/webhook/<YOUR_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "msgtype": "markdown",
    "markdown": {
      "content": "### 服务告警\n> 状态：恢复正常"
    }
  }'

# 3. 通用 JSON 格式指定已验证收件邮箱
curl -X POST "https://mail-push.example.com/webhook/<YOUR_TOKEN>?to=you@example.com" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "备份完成",
    "format": "markdown",
    "content": "**数据库备份已完成**\n- 耗时：12s"
  }'
```

## 部署配置（避免提交个人域名与邮箱）

1. 在 Cloudflare **Email Service → Email Sending** 中接入你的发信域名，并在 **Destination Addresses** 中验证你的收件邮箱（Workers Free 计划向已验证收件邮箱发信免费且不计配额）。
2. 复制 [wrangler.jsonc](wrangler.jsonc) 为 `wrangler.local.jsonc`（已在 `.gitignore` 中忽略），填入你自己的 `FROM_EMAIL`、`DEFAULT_TO` 以及可选的 `routes` 自定义域名。
3. 设置你自定义的短路径密钥并部署：

```bash
npm install
npm run cf-typegen
npm run check
npm test
npm run build
npx wrangler secret put WEBHOOK_TOKEN -c wrangler.local.jsonc
npx wrangler deploy -c wrangler.local.jsonc
```

## 开源协议

[AGPL-3.0](LICENSE)

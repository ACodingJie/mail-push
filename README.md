# Mail Push (Cloudflare Workers Edition)

Mail Push 是一个基于 **Cloudflare Workers** 与 **Cloudflare Email Service**（`send_email` Binding）构建的无服务器 Webhook 邮件推送服务，通过 **Workers Static Assets** 同域免费托管前端界面，并内置 Cloudflare 原生 **Rate Limiting** 频率保护。

## 默认 Webhook 地址

直接将你部署后的服务根地址配置为 Webhook 即可（免 Token、免填写邮箱时默认发送到 `DEFAULT_TO`）：

```
https://mail-push.example.com
```

- `GET /`：访问前端链接生成与在线测试页面
- `POST /`：默认 Webhook 入口，自动识别以下格式并发送到默认邮箱：
  - **企业微信机器人格式**（检测到 `msgtype`）
  - **Discord Webhook 格式**（检测到 `embeds` 或 `username`）
  - **通用 JSON 格式**（支持 `title`/`subject`、`content`/`markdown`/`html`/`text` 或任意 JSON 对象）
  - **纯文本**（直接 POST 纯文本字符串）
- 也支持显式指定格式与自定义收件人：
  - `POST /send`、`POST /discord`、`POST /push`（默认发给 `DEFAULT_TO`）
  - `POST /send/you@example.com` 或 `POST /?to=you@example.com`（发给指定已验证邮箱）

## 频率限制与安全监控

在 [wrangler.jsonc](wrangler.jsonc) 中内置双层 Cloudflare Workers 原生 `ratelimits` 限流（同时按单 IP 与全局统计）：

- **突发限流（`RATE_LIMIT_BURST`）**：每 10 秒最多 **5 次**
- **持续限流（`RATE_LIMIT_MINUTE`）**：每 60 秒最多 **15 次**
- 超出频率自动返回 `HTTP 429 Too Many Requests`（含 `Retry-After` 头），拒绝发送邮件，并在 Workers Observability Logs 中写入 `event: "rate_limit_exceeded"` 结构化日志。
- 如需开启 Token 鉴权，只需将 `REQUIRE_TOKEN` 或 `REQUIRE_TOKEN_FOR_CUSTOM_TO` 设为 `"true"` 并通过 `npx wrangler secret put WEBHOOK_TOKEN` 设置密钥即可生效（无需改代码）。

## 请求示例

```bash
# 1. 最简纯文本推送到默认邮箱
curl -X POST "https://mail-push.example.com" \
  -H "Content-Type: text/plain" \
  -d "服务器告警：CPU 使用率超过 90%"

# 2. 企业微信 Markdown 格式（直接发到根地址即可自动识别）
curl -X POST "https://mail-push.example.com" \
  -H "Content-Type: application/json" \
  -d '{
    "msgtype": "markdown",
    "markdown": {
      "content": "### 服务告警\n> 状态：恢复正常"
    }
  }'

# 3. 通用 JSON 格式指定已验证收件邮箱
curl -X POST "https://mail-push.example.com/?to=you@example.com" \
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
3. 使用本地配置文件部署：

```bash
npm install
npm run cf-typegen
npm run check
npm test
npm run build
npx wrangler deploy -c wrangler.local.jsonc
```

## 开源协议

[AGPL-3.0](LICENSE)

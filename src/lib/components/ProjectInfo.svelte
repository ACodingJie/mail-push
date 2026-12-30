<div class="docs">
  <h2>关于 Mail Push (Cloudflare Workers 版)</h2>
  <p>
    Mail Push 基于 <strong>Cloudflare Workers</strong> 与 <strong>Cloudflare Email Service</strong> 构建，通过统一
    <code>/webhook/&lt;token&gt;</code> 入口自动识别企业微信、Discord、通用 JSON 或纯文本格式并推送为美观邮件。
  </p>

  <h3>特性与防护机制</h3>
  <ul>
    <li><strong>统一路由 <code>/webhook/&lt;token&gt;</code></strong>：自动识别请求体格式并发送到默认收件人；也支持 <code>/send/&lt;token&gt;</code>、<code>/discord/&lt;token&gt;</code>、<code>/push/&lt;token&gt;</code> 及 <code>/&lt;token&gt;</code>。</li>
    <li><strong>Token 鉴权 + 防扫描拦截</strong>：默认校验 Worker Secret <code>WEBHOOK_TOKEN</code>（常量时间比对），并直接拒绝表单探测请求（HTTP 415），彻底免疫公网扫描器。</li>
    <li><strong>内置频率限制保护</strong>：接入 Cloudflare Workers 原生 Rate Limiting，默认每 10 秒最多 5 次突发、每分钟最多 15 次（按 IP 与全局双维度限流），超限自动返回 <code>HTTP 429</code>。</li>
    <li><strong>免费额度说明</strong>：Cloudflare Workers Free 计划向已验证的收件邮箱发信<strong>完全免费且不计发信配额</strong>，未验证外部邮箱会被 Cloudflare 自动拦截。</li>
  </ul>

  <h3>开源地址</h3>
  <p>
    项目仓库：<a href="https://github.com/ACodingJie/mail-push" target="_blank" rel="noreferrer">github.com/ACodingJie/mail-push</a>
    （基于 <a href="https://github.com/xausky/mail-push" target="_blank" rel="noreferrer">xausky/mail-push</a> 改造适配 Cloudflare Workers）。
  </p>
</div>

<style>
  .docs {
    margin-top: 28px;
    padding: 18px 20px;
    background-color: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    color: #334155;
    font-size: 14px;
    line-height: 1.65;
  }

  .docs h2 {
    margin-top: 0;
    font-size: 18px;
    color: #0f172a;
  }

  .docs h3 {
    font-size: 15px;
    color: #1e293b;
    margin-bottom: 8px;
  }

  .docs code {
    background-color: #e2e8f0;
    padding: 2px 5px;
    border-radius: 4px;
    font-size: 12px;
  }

  .docs a {
    color: #2563eb;
    text-decoration: none;
  }

  .docs a:hover {
    text-decoration: underline;
  }
</style>

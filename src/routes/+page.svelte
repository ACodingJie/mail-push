<script lang="ts">
  import FormInput from '$lib/components/FormInput.svelte';
  import TabPanel from '$lib/components/TabPanel.svelte';
  import WebhookTab from '$lib/components/WebhookTab.svelte';
  import ProjectInfo from '$lib/components/ProjectInfo.svelte';
  import {
    fetchPublicConfig,
    fetchWebhookFormats,
    sendTestWebhook,
    type PublicConfig,
    type TestSendResult,
    type WebhookFormat
  } from '$lib/api';
  import { onMount } from 'svelte';

  let webhookToken = '';
  let recipientEmail = '';
  let activeTab = 'send';

  let publicConfig: PublicConfig | null = null;
  let webhookFormats: WebhookFormat[] = [];
  let tabs: { id: string; label: string }[] = [];
  let loadError = '';

  let copyButtonText: Record<string, string> = {};
  let testingMap: Record<string, boolean> = {};
  let testResultMap: Record<string, TestSendResult | null> = {};

  onMount(async () => {
    const [cfg, formats] = await Promise.all([fetchPublicConfig(), fetchWebhookFormats()]);
    publicConfig = cfg;
    webhookFormats = formats;

    if (webhookFormats.length === 0) {
      loadError = '未能加载 Webhook 格式列表，请确认 Worker API 已正常运行。';
      return;
    }

    tabs = webhookFormats.map((format) => ({
      id: format.key,
      label: format.name
    }));
    activeTab = tabs[0].id;
    initCopyButtonText();
  });

  function urlSafeBase64Encode(str: string): string {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function initCopyButtonText() {
    const next: Record<string, string> = { webhook: '复制' };
    webhookFormats.forEach((format) => {
      next[format.key] = '复制';
      next[`${format.key}Example`] = '复制';
    });
    copyButtonText = next;
  }

  function getOrigin(): string {
    return typeof window !== 'undefined' ? window.location.origin : 'https://mail-push.example.com';
  }

  function getUnifiedWebhookLink(emailInput: string, tokenInput: string): string {
    const origin = getOrigin();
    const email = emailInput.trim();
    const token = tokenInput.trim();

    if (!email && !token) {
      return `${origin}/webhook/<YOUR_TOKEN>`;
    }
    if (!email && token) {
      return `${origin}/webhook/${encodeURIComponent(token)}`;
    }
    if (email && !token) {
      return `${origin}/webhook/${encodeURIComponent(email)}`;
    }
    return `${origin}/webhook/${urlSafeBase64Encode(`${email}|${token}`)}`;
  }

  function getWebhookLink(key: string, emailInput: string, tokenInput: string): string {
    const origin = getOrigin();
    const email = emailInput.trim();
    const token = tokenInput.trim();

    if (!email && !token) {
      return `${origin}/${key}/<YOUR_TOKEN>`;
    }
    if (email && !token) {
      return `${origin}/${key}/${encodeURIComponent(email)}`;
    }
    if (!email && token) {
      return `${origin}/${key}/${encodeURIComponent(token)}`;
    }
    return `${origin}/${key}/${urlSafeBase64Encode(`${email}|${token}`)}`;
  }

  function getWebhookExample(key: string, emailInput: string, tokenInput: string): string {
    const format = webhookFormats.find((f) => f.key === key);
    if (!format) return '';
    return format.example.replace('<WEBHOOK_URL>', getWebhookLink(key, emailInput, tokenInput));
  }

  $: unifiedWebhookLink = getUnifiedWebhookLink(recipientEmail, webhookToken);
  $: needsToken = Boolean(
    !publicConfig ||
      publicConfig.require_token ||
      (recipientEmail.trim() && publicConfig.require_token_for_custom_to)
  );
  $: canTestSend = !needsToken || webhookToken.trim().length > 0;

  async function copyToClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.error('复制失败:', err);
      return false;
    }
  }

  async function handleCopy(type: string) {
    let textToCopy = '';
    if (type === 'webhook') {
      textToCopy = unifiedWebhookLink;
    } else if (type.endsWith('Example')) {
      textToCopy = getWebhookExample(type.replace('Example', ''), recipientEmail, webhookToken);
    } else {
      textToCopy = getWebhookLink(type, recipientEmail, webhookToken);
    }

    const success = await copyToClipboard(textToCopy);
    copyButtonText = { ...copyButtonText, [type]: success ? '已复制！' : '复制失败' };
    setTimeout(() => {
      copyButtonText = { ...copyButtonText, [type]: '复制' };
    }, 2000);
  }

  async function handleTestSend(formatKey: WebhookFormat['key'], useUnified = false) {
    if (!canTestSend) {
      alert('请先填写访问密钥（WEBHOOK_TOKEN）后再测试发送');
      return;
    }

    const mapKey = useUnified ? 'webhook' : formatKey;
    testingMap = { ...testingMap, [mapKey]: true };
    testResultMap = { ...testResultMap, [mapKey]: null };
    try {
      const targetUrl = useUnified
        ? unifiedWebhookLink
        : getWebhookLink(formatKey, recipientEmail, webhookToken);
      const result = await sendTestWebhook(targetUrl, formatKey);
      testResultMap = { ...testResultMap, [mapKey]: result };
    } catch (err) {
      testResultMap = {
        ...testResultMap,
        [mapKey]: {
          ok: false,
          status: 0,
          body: err instanceof Error ? err.message : String(err)
        }
      };
    } finally {
      testingMap = { ...testingMap, [mapKey]: false };
    }
  }
</script>

<main>
  <header class="hero">
    <h1>Mail Push</h1>
    <p class="subtitle">基于 Cloudflare Workers &amp; Email Service 的 Webhook 邮件推送服务</p>
    {#if publicConfig}
      <div class="status-badges">
        {#if publicConfig.email_domain}
          <span class="badge">发信域名：{publicConfig.email_domain}</span>
        {/if}
        {#if publicConfig.has_default_to}
          <span class="badge badge-ok">
            默认收件人：{publicConfig.default_to_masked.join(', ')}
          </span>
        {/if}
        {#if publicConfig.require_token}
          <span class="badge badge-auth">已启用 Token 鉴权保护</span>
        {/if}
        <span class="badge badge-rate">
          频控：{publicConfig.rate_limit.burst_per_10s}次/10秒 · {publicConfig.rate_limit.sustained_per_60s}次/分钟
        </span>
      </div>
    {/if}
  </header>

  {#if loadError}
    <div class="alert-error">{loadError}</div>
  {/if}

  <section class="card">
    <h3 class="section-title">Webhook 配置</h3>
    {#if needsToken}
      <FormInput
        id="webhook_token"
        label="访问密钥:"
        bind:value={webhookToken}
        placeholder="输入 Worker 配置的 WEBHOOK_TOKEN 路径密钥"
        autocomplete="off"
      />
    {/if}

    <FormInput
      id="recipient_email"
      label="收件邮箱:"
      bind:value={recipientEmail}
      placeholder="可选：留空则发往默认收件人（多个用逗号分隔）"
      autocomplete="off"
    />

    <div class="hint">
      提示：收件邮箱留空即发往默认收件人；Workers Free 计划下自定义邮箱需先在 Cloudflare 后台完成验证。
    </div>
  </section>

  <section class="card default-box">
    <div class="default-header">
      <div>
        <h2>统一 Webhook 地址（/webhook，自动识别所有格式）</h2>
        <p class="small-desc">向此地址 POST 企业微信 / Discord / 通用 JSON 或纯文本，自动识别格式并推送邮件。</p>
      </div>
      <div class="default-actions">
        <button type="button" on:click={() => handleCopy('webhook')}>
          {copyButtonText.webhook || '复制'}
        </button>
        <button
          type="button"
          class="btn-secondary"
          disabled={Boolean(testingMap.webhook) || !canTestSend}
          on:click={() => handleTestSend('push', true)}
        >
          {testingMap.webhook ? '发送中...' : '测试发送'}
        </button>
      </div>
    </div>

    <div class="root-url">{unifiedWebhookLink}</div>

    {#if testResultMap.webhook}
      <div
        class="test-feedback"
        class:success={testResultMap.webhook.ok}
        class:error={!testResultMap.webhook.ok}
      >
        <strong>
          {testResultMap.webhook.ok
            ? '/webhook 测试发送成功'
            : `测试发送失败 (HTTP ${testResultMap.webhook.status})`}
        </strong>
        <pre>{typeof testResultMap.webhook.body === 'string'
            ? testResultMap.webhook.body
            : JSON.stringify(testResultMap.webhook.body, null, 2)}</pre>
      </div>
    {/if}
  </section>

  {#if webhookFormats.length > 0}
    <section id="result">
      <TabPanel {tabs} bind:activeTab>
        {#each webhookFormats as format}
          {#if activeTab === format.key}
            <WebhookTab
              {format}
              link={getWebhookLink(format.key, recipientEmail, webhookToken)}
              exampleCode={getWebhookExample(format.key, recipientEmail, webhookToken)}
              onCopyLink={() => handleCopy(format.key)}
              onCopyExample={() => handleCopy(`${format.key}Example`)}
              onTestSend={() => handleTestSend(format.key, false)}
              testing={Boolean(testingMap[format.key])}
              testResult={testResultMap[format.key] ?? null}
              copyLinkButtonText={copyButtonText[format.key] || '复制'}
              copyExampleButtonText={copyButtonText[`${format.key}Example`] || '复制'}
            />
          {/if}
        {/each}
      </TabPanel>
    </section>
  {/if}

  <ProjectInfo />
</main>

<style>
  main {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    max-width: 820px;
    margin: 24px auto;
    padding: 0 20px 40px;
    color: #0f172a;
  }

  .hero {
    margin-bottom: 18px;
  }

  h1 {
    margin: 0 0 6px;
    font-size: 28px;
    color: #0f172a;
  }

  .subtitle {
    margin: 0 0 12px;
    color: #475569;
    font-size: 14px;
  }

  .status-badges {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .badge {
    display: inline-block;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 12px;
    background-color: #e0f2fe;
    color: #0369a1;
  }

  .badge-ok {
    background-color: #dcfce7;
    color: #166534;
  }

  .badge-auth {
    background-color: #fef3c7;
    color: #92400e;
  }

  .badge-rate {
    background-color: #f3e8ff;
    color: #6b21a8;
  }

  .alert-error {
    margin-bottom: 16px;
    padding: 12px 14px;
    background-color: #fef2f2;
    border: 1px solid #fecaca;
    color: #991b1b;
    border-radius: 6px;
    font-size: 14px;
  }

  .card {
    padding: 18px 20px;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    background-color: #ffffff;
    margin-bottom: 16px;
  }

  .default-box {
    border-color: #bfdbfe;
    background-color: #f8fbff;
  }

  .default-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }

  .default-box h2 {
    margin: 0 0 4px;
    font-size: 17px;
    color: #1e3a8a;
  }

  .small-desc {
    margin: 0;
    font-size: 13px;
    color: #475569;
  }

  .default-actions {
    display: flex;
    gap: 8px;
  }

  .root-url {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 6px;
    background-color: #ffffff;
    border: 1px solid #cbd5e1;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 14px;
    color: #0f172a;
    word-break: break-all;
  }

  .section-title {
    margin: 0 0 14px;
    font-size: 15px;
    color: #1e293b;
  }

  .hint {
    margin: 4px 0 0 110px;
    font-size: 12px;
    color: #64748b;
  }

  button {
    background-color: #2563eb;
    color: white;
    padding: 8px 16px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
    transition: background-color 0.2s ease;
  }

  button:hover:not(:disabled) {
    background-color: #1d4ed8;
  }

  button:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .btn-secondary {
    background-color: #0ea5e9;
  }

  .btn-secondary:hover:not(:disabled) {
    background-color: #0284c7;
  }

  .test-feedback {
    margin-top: 12px;
    padding: 12px 14px;
    border-radius: 6px;
    font-size: 13px;
  }

  .test-feedback.success {
    background-color: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
  }

  .test-feedback.error {
    background-color: #fef2f2;
    border: 1px solid #fecaca;
    color: #991b1b;
  }

  .test-feedback pre {
    margin: 8px 0 0;
    white-space: pre-wrap;
    word-break: break-all;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  #result {
    padding: 18px 20px;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    background-color: #f8fafc;
  }
</style>

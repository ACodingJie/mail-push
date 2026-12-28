<script lang="ts">
  import LinkResult from './LinkResult.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import type { TestSendResult, WebhookFormat } from '$lib/api';

  export let format: WebhookFormat;
  export let link = '';
  export let exampleCode = '';
  export let onCopyLink: () => void;
  export let onCopyExample: () => void;
  export let onTestSend: (() => void) | undefined = undefined;
  export let testing = false;
  export let testResult: TestSendResult | null = null;
  export let copyLinkButtonText = '复制';
  export let copyExampleButtonText = '复制';
</script>

<div>
  <div class="tab-header">
    <h4>{format.name} Webhook 链接</h4>
    {#if onTestSend}
      <button type="button" class="test-btn" on:click={onTestSend} disabled={testing}>
        {testing ? '发送中...' : '发送测试邮件'}
      </button>
    {/if}
  </div>

  {#if format.description}
    <p class="desc">{format.description}</p>
  {/if}

  <LinkResult
    {link}
    onCopy={onCopyLink}
    copyButtonText={copyLinkButtonText}
  />

  {#if testResult}
    <div class="test-feedback" class:success={testResult.ok} class:error={!testResult.ok}>
      <strong>{testResult.ok ? '测试发送成功' : `测试发送失败 (HTTP ${testResult.status})`}</strong>
      <pre>{typeof testResult.body === 'string' ? testResult.body : JSON.stringify(testResult.body, null, 2)}</pre>
    </div>
  {/if}

  <p class="doc-link">
    格式参考：<a href={format.document_url} target="_blank" rel="noreferrer">{format.name} 文档</a>
  </p>

  <h5>请求示例：</h5>
  <CodeBlock
    code={exampleCode}
    language="curl"
    onCopy={onCopyExample}
    copyButtonText={copyExampleButtonText}
  />
</div>

<style>
  .tab-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  h4 {
    margin: 0;
    color: #1e40af;
  }

  h5 {
    margin-bottom: 6px;
    color: #334155;
  }

  .desc {
    margin: 8px 0 0;
    font-size: 13px;
    color: #475569;
  }

  .doc-link {
    font-size: 13px;
    color: #475569;
  }

  .doc-link a {
    color: #2563eb;
    text-decoration: none;
  }

  .doc-link a:hover {
    text-decoration: underline;
  }

  .test-btn {
    background-color: #0ea5e9;
    color: white;
    padding: 8px 14px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
    transition: background-color 0.2s ease;
  }

  .test-btn:hover:not(:disabled) {
    background-color: #0284c7;
  }

  .test-btn:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .test-feedback {
    margin: 12px 0;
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
</style>

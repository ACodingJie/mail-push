<script lang="ts">
  export let code = '';
  export let language = 'curl';
  export let onCopy: () => void;
  export let copyButtonText = '复制';
</script>

<div class="code-block-container">
  <div class="code-block-header">
    <span>{language}</span>
    <button type="button" on:click={onCopy}>{copyButtonText}</button>
  </div>
  <pre class="code-block">{code}</pre>
</div>

<style>
  .code-block-container {
    position: relative;
    margin: 15px 0;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid #e2e8f0;
  }

  .code-block-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background-color: #f1f5f9;
    padding: 8px 15px;
    border-bottom: 1px solid #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    color: #475569;
  }

  .code-block-header button {
    padding: 4px 10px;
    font-size: 12px;
    background-color: #2563eb;
    color: white;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    transition: background-color 0.2s ease;
  }

  .code-block-header button:hover {
    background-color: #1d4ed8;
  }

  .code-block {
    margin: 0;
    padding: 15px;
    background-color: #0f172a;
    color: #e2e8f0;
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px;
    line-height: 1.55;
  }
</style>

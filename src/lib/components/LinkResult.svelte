<script lang="ts">
  export let link = '';
  export let onCopy: () => void;
  export let copyButtonText = '复制';
</script>

<div class="result-container">
  <p>{link}</p>
  <button on:click={onCopy}>{copyButtonText}</button>
</div>

<style>
  .result-container {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 15px 0;
  }
  
  .result-container p {
    word-break: break-all;
    margin: 0;
    flex-grow: 1;
  }
  
  button {
    background-color: #2563eb;
    color: white;
    padding: 8px 16px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    transition: background-color 0.2s ease;
  }

  button:hover {
    background-color: #1d4ed8;
  }
</style> 
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHref(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '#';
}

function renderInlineMarkdown(text: string): string {
  const codeSpans: string[] = [];
  let out = text.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  out = escapeHtml(out);

  // Images ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, url: string) => {
    return `<img src="${safeHref(url)}" alt="${alt}" />`;
  });

  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${safeHref(url)}">${label}</a>`;
  });

  // Bold, italic, strikethrough
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');

  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSpans[Number(idx)] ?? '');
  return out;
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block ```lang
    if (/^\s*```/.test(line)) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      html.push('<hr />');
      i++;
      continue;
    }

    // Heading #..######
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote >
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      html.push(`<blockquote>${renderInlineMarkdown(quoteLines.join('\n')).replace(/\n/g, '<br>')}</blockquote>`);
      continue;
    }

    // Unordered list - / * / +
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
        i++;
      }
      html.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list 1.
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
        i++;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|([-*_])\2{2,}\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    html.push(`<p>${paraLines.map(renderInlineMarkdown).join('<br>')}</p>`);
  }

  return html.join('\n');
}

export function stripHtml(input: string): string {
  const withoutBlocks = input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const decoded = withoutBlocks
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  return decoded
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildSummary(htmlOrText: string, fallback = 'Mail Push Notification'): string {
  const plain = stripHtml(htmlOrText).replace(/\s+/g, ' ').trim();
  if (!plain) return fallback;
  return plain.length > 80 ? `${plain.slice(0, 80)}...` : plain;
}

export function formatTimestamp(date = new Date()): string {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
  );
}

export function wrapHtml(body: string, title?: string): string {
  const safeTitle = title ? escapeHtml(title) : 'Mail Push';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeTitle}</title>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    line-height: 1.65;
    color: #1f2937;
    margin: 0;
    padding: 0;
    background-color: #f3f4f6;
  }
  .wrapper {
    max-width: 720px;
    margin: 24px auto;
    background-color: #ffffff;
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
  }
  .header {
    background: linear-gradient(135deg, #2563eb, #0ea5e9);
    color: #ffffff;
    padding: 18px 24px;
    font-size: 16px;
    font-weight: 600;
  }
  .content {
    padding: 24px;
    word-break: break-word;
  }
  .content h1, .content h2, .content h3, .content h4 {
    color: #111827;
    margin-top: 1.2em;
    margin-bottom: 0.5em;
  }
  .content p {
    margin: 0.75em 0;
  }
  .content img {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
  }
  .content a {
    color: #2563eb;
    text-decoration: none;
  }
  .content a:hover {
    text-decoration: underline;
  }
  .content blockquote {
    border-left: 4px solid #cbd5e1;
    margin: 1em 0;
    padding: 0.5em 1em;
    color: #4b5563;
    background-color: #f8fafc;
  }
  .content code {
    background-color: #f1f5f9;
    padding: 2px 5px;
    border-radius: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.9em;
  }
  .content pre {
    background-color: #0f172a;
    color: #e2e8f0;
    padding: 14px;
    border-radius: 6px;
    overflow-x: auto;
  }
  .content pre code {
    background-color: transparent;
    padding: 0;
    color: inherit;
  }
  .embed-card {
    border-left: 4px solid #5865f2;
    background-color: #f8fafc;
    border-radius: 0 6px 6px 0;
    padding: 12px 16px;
    margin: 12px 0;
  }
  .embed-fields {
    width: 100%;
    border-collapse: collapse;
    margin-top: 8px;
  }
  .embed-fields td {
    padding: 6px 8px;
    border-top: 1px solid #e2e8f0;
    vertical-align: top;
    font-size: 14px;
  }
  .embed-fields td:first-child {
    font-weight: 600;
    width: 30%;
    color: #334155;
  }
  .news-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .news-item {
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    padding: 14px;
    margin-bottom: 12px;
  }
  .footer {
    background-color: #f8fafc;
    color: #6b7280;
    text-align: center;
    padding: 14px 24px;
    font-size: 12px;
    border-top: 1px solid #e5e7eb;
  }
</style>
</head>
<body>
<div class="wrapper">
  <div class="header">${safeTitle}</div>
  <div class="content">
    ${body}
  </div>
  <div class="footer">
    Powered by Mail Push on Cloudflare Workers &amp; Email Service
  </div>
</div>
</body>
</html>`;
}

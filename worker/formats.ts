import {
  buildSummary,
  escapeHtml,
  formatTimestamp,
  renderMarkdown,
  safeHref,
  stripHtml,
  wrapHtml
} from './html';

export type FormatKey = 'send' | 'discord' | 'push';

export interface FormatMetadata {
  key: FormatKey;
  name: string;
  description: string;
  document_url: string;
  example: string;
}

export type RenderedAttachment =
  | {
      content: string;
      filename: string;
      type: string;
      disposition: 'attachment';
      contentId?: undefined;
    }
  | {
      content: string;
      filename: string;
      type: string;
      disposition: 'inline';
      contentId: string;
    };

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  fromName?: string;
  attachments?: RenderedAttachment[];
  overrideTo?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
}

export const FORMATS: FormatMetadata[] = [
  {
    key: 'send',
    name: '企业微信',
    description: '兼容企业微信群机器人 Webhook，支持 text / markdown / image / news',
    document_url: 'https://developer.work.weixin.qq.com/document/path/91770',
    example: `curl -X POST "<WEBHOOK_URL>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "msgtype": "markdown",
    "markdown": {
      "content": "### 服务告警通知\\n> 节点：**prod-01**\\n> 状态：恢复正常"
    }
  }'`
  },
  {
    key: 'discord',
    name: 'Discord',
    description: '兼容 Discord Webhook，支持 username / content / embeds',
    document_url: 'https://discord.com/developers/docs/resources/webhook#execute-webhook',
    example: `curl -X POST "<WEBHOOK_URL>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "Monitor Bot",
    "embeds": [
      {
        "title": "Mail Push 测试通知",
        "description": "通过 Cloudflare Email Service 发送成功"
      }
    ]
  }'`
  },
  {
    key: 'push',
    name: '通用 JSON',
    description: '通用 Webhook 推送，支持 title / content / markdown / html',
    document_url: 'https://github.com/ACodingJie/mail-push',
    example: `curl -X POST "<WEBHOOK_URL>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "部署完成通知",
    "format": "markdown",
    "content": "**mail-push** 已部署到 Cloudflare Workers\\n- 时间：刚刚\\n- 状态：正常"
  }'`
  }
];

export function isFormatKey(value: string): value is FormatKey {
  return value === 'send' || value === 'discord' || value === 'push';
}

export function detectFormatFromPayload(payload: Record<string, unknown>): FormatKey {
  if (typeof payload.msgtype === 'string' && payload.msgtype.trim()) {
    return 'send';
  }
  const hasDiscordShape =
    Array.isArray(payload.embeds) ||
    (typeof payload.username === 'string' &&
      !('title' in payload) &&
      !('subject' in payload) &&
      !('markdown' in payload) &&
      !('html' in payload));
  if (hasDiscordShape) {
    return 'discord';
  }
  return 'push';
}

function detectImageType(base64: string): { mime: string; ext: string } {
  const trimmed = base64.trim();
  if (trimmed.startsWith('/9j/')) return { mime: 'image/jpeg', ext: 'jpg' };
  if (trimmed.startsWith('R0lGOD')) return { mime: 'image/gif', ext: 'gif' };
  if (trimmed.startsWith('UklGR')) return { mime: 'image/webp', ext: 'webp' };
  return { mime: 'image/png', ext: 'png' };
}

function stripBase64DataUrl(input: string): { base64: string; mime?: string } {
  const match = input.trim().match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (match) {
    return { mime: match[1], base64: match[2].replace(/\s+/g, '') };
  }
  return { base64: input.replace(/\s+/g, '') };
}

function formatColorHex(color: unknown): string {
  if (typeof color === 'number' && Number.isFinite(color)) {
    return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
  }
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) {
    return color;
  }
  return '#5865f2';
}

function renderWecomPayload(payload: Record<string, unknown>, now: string): RenderedEmail {
  const msgtype = typeof payload.msgtype === 'string' ? payload.msgtype : '';
  let bodyHtml = '';
  let attachments: RenderedAttachment[] | undefined;

  if (msgtype === 'text') {
    const textObj = (payload.text ?? {}) as Record<string, unknown>;
    const content = typeof textObj.content === 'string' ? textObj.content : '';
    if (!content) {
      throw new Error('WeCom text message requires text.content');
    }
    bodyHtml = `<p>${escapeHtml(content).replace(/\r?\n/g, '<br>')}</p>`;
  } else if (msgtype === 'markdown' || msgtype === 'markdown_v2') {
    const mdObj = ((payload.markdown ?? payload.markdown_v2) ?? {}) as Record<string, unknown>;
    const content = typeof mdObj.content === 'string' ? mdObj.content : '';
    if (!content) {
      throw new Error('WeCom markdown message requires markdown.content');
    }
    bodyHtml = renderMarkdown(content);
  } else if (msgtype === 'image') {
    const imageObj = (payload.image ?? {}) as Record<string, unknown>;
    const rawBase64 = typeof imageObj.base64 === 'string' ? imageObj.base64 : '';
    if (!rawBase64) {
      throw new Error('WeCom image message requires image.base64');
    }
    const stripped = stripBase64DataUrl(rawBase64);
    const detected = detectImageType(stripped.base64);
    const mime = stripped.mime ?? detected.mime;
    const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') || detected.ext;
    const contentId = 'wecom-image';
    attachments = [
      {
        content: stripped.base64,
        filename: `image.${ext}`,
        type: mime,
        disposition: 'inline',
        contentId
      }
    ];
    bodyHtml = `<h2>Image Message - ${escapeHtml(now)}</h2><p><img src="cid:${contentId}" alt="Image Message" /></p>`;
  } else if (msgtype === 'news') {
    const newsObj = (payload.news ?? {}) as Record<string, unknown>;
    const articles = Array.isArray(newsObj.articles) ? newsObj.articles : [];
    if (articles.length === 0) {
      throw new Error('WeCom news message requires news.articles');
    }
    const items = articles
      .map((raw) => {
        const article = (raw ?? {}) as Record<string, unknown>;
        const title = typeof article.title === 'string' ? article.title : 'Untitled';
        const description = typeof article.description === 'string' ? article.description : '';
        const url = typeof article.url === 'string' ? article.url : '';
        const picurl = typeof article.picurl === 'string' ? article.picurl : '';
        const imgTag = picurl
          ? `<p><img src="${safeHref(picurl)}" alt="${escapeHtml(title)}" /></p>`
          : '';
        const titleTag = url
          ? `<h3><a href="${safeHref(url)}">${escapeHtml(title)}</a></h3>`
          : `<h3>${escapeHtml(title)}</h3>`;
        const descTag = description ? `<p>${escapeHtml(description)}</p>` : '';
        return `<li class="news-item">${titleTag}${imgTag}${descTag}</li>`;
      })
      .join('');
    bodyHtml = `<ul class="news-list">${items}</ul>`;
  } else {
    throw new Error(`Unsupported WeCom msgtype: "${msgtype || '(empty)'}"`);
  }

  const subject = buildSummary(bodyHtml, `WeCom Notification (${now})`);
  return {
    subject,
    html: wrapHtml(bodyHtml, subject),
    text: stripHtml(bodyHtml) || subject,
    attachments
  };
}

function renderDiscordPayload(payload: Record<string, unknown>, now: string): RenderedEmail {
  const username = typeof payload.username === 'string' ? payload.username.trim() : '';
  const content = typeof payload.content === 'string' ? payload.content.trim() : '';
  const embeds = Array.isArray(payload.embeds) ? payload.embeds : [];

  if (!content && embeds.length === 0) {
    throw new Error('Discord webhook payload requires content or embeds');
  }

  const parts: string[] = [];
  const heading = username ? `Message from ${username}` : 'Discord Message';
  parts.push(`<h2>${escapeHtml(heading)}</h2>`);

  if (content) {
    parts.push(renderMarkdown(content));
  }

  let firstEmbedTitle = '';
  for (const rawEmbed of embeds) {
    const embed = (rawEmbed ?? {}) as Record<string, unknown>;
    const title = typeof embed.title === 'string' ? embed.title.trim() : '';
    const description = typeof embed.description === 'string' ? embed.description : '';
    const url = typeof embed.url === 'string' ? embed.url : '';
    const color = formatColorHex(embed.color);
    const fields = Array.isArray(embed.fields) ? embed.fields : [];
    const footer = (embed.footer ?? {}) as Record<string, unknown>;
    const footerText = typeof footer.text === 'string' ? footer.text : '';

    if (!firstEmbedTitle && title) firstEmbedTitle = title;

    const embedInner: string[] = [];
    if (title) {
      embedInner.push(
        url
          ? `<h3><a href="${safeHref(url)}">${escapeHtml(title)}</a></h3>`
          : `<h3>${escapeHtml(title)}</h3>`
      );
    }
    if (description) {
      embedInner.push(renderMarkdown(description));
    }
    if (fields.length > 0) {
      const rows = fields
        .map((rawField) => {
          const field = (rawField ?? {}) as Record<string, unknown>;
          const name = typeof field.name === 'string' ? field.name : '';
          const value = typeof field.value === 'string' ? field.value : '';
          return `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(value).replace(/\r?\n/g, '<br>')}</td></tr>`;
        })
        .join('');
      embedInner.push(`<table class="embed-fields">${rows}</table>`);
    }
    if (footerText) {
      embedInner.push(`<p style="font-size:12px;color:#64748b;margin-top:8px;">${escapeHtml(footerText)}</p>`);
    }

    parts.push(`<div class="embed-card" style="border-left-color:${color}">${embedInner.join('')}</div>`);
  }

  const bodyHtml = parts.join('\n');
  const subject = firstEmbedTitle
    ? username
      ? `[${username}] ${firstEmbedTitle}`
      : firstEmbedTitle
    : username
      ? `Message from ${username}`
      : buildSummary(bodyHtml, `Discord Notification (${now})`);

  return {
    subject,
    html: wrapHtml(bodyHtml, subject),
    text: stripHtml(bodyHtml) || subject,
    fromName: username ? `Mail Push (${username})` : undefined
  };
}

function renderPushPayload(payload: Record<string, unknown>, now: string): RenderedEmail {
  const titleInput =
    typeof payload.title === 'string'
      ? payload.title.trim()
      : typeof payload.subject === 'string'
        ? payload.subject.trim()
        : '';

  const explicitFormat =
    typeof payload.format === 'string' ? payload.format.trim().toLowerCase() : '';

  const htmlInput = typeof payload.html === 'string' ? payload.html : '';
  const markdownInput = typeof payload.markdown === 'string' ? payload.markdown : '';
  const textInput = typeof payload.text === 'string' ? payload.text : '';
  const genericContent =
    typeof payload.content === 'string'
      ? payload.content
      : typeof payload.body === 'string'
        ? payload.body
        : typeof payload.message === 'string'
          ? payload.message
          : '';

  let bodyHtml = '';
  let plainText = '';

  if (htmlInput) {
    bodyHtml = htmlInput;
    plainText = textInput || stripHtml(htmlInput);
  } else if (markdownInput) {
    bodyHtml = renderMarkdown(markdownInput);
    plainText = textInput || stripHtml(bodyHtml);
  } else if (genericContent) {
    if (explicitFormat === 'html') {
      bodyHtml = genericContent;
      plainText = textInput || stripHtml(genericContent);
    } else if (explicitFormat === 'markdown' || explicitFormat === 'md') {
      bodyHtml = renderMarkdown(genericContent);
      plainText = textInput || stripHtml(bodyHtml);
    } else {
      bodyHtml = `<p>${escapeHtml(genericContent).replace(/\r?\n/g, '<br>')}</p>`;
      plainText = textInput || genericContent;
    }
  } else if (textInput) {
    bodyHtml = `<p>${escapeHtml(textInput).replace(/\r?\n/g, '<br>')}</p>`;
    plainText = textInput;
  } else {
    // Fallback: format arbitrary JSON payload nicely so generic webhooks always work
    const prettyJson = JSON.stringify(payload, null, 2);
    bodyHtml = `<pre><code>${escapeHtml(prettyJson)}</code></pre>`;
    plainText = prettyJson;
  }

  const subject = titleInput || buildSummary(plainText || bodyHtml, `Mail Push (${now})`);
  const fromName = typeof payload.from_name === 'string' && payload.from_name.trim()
    ? payload.from_name.trim()
    : undefined;

  const overrideTo =
    typeof payload.to === 'string' || Array.isArray(payload.to)
      ? (payload.to as string | string[])
      : undefined;
  const cc =
    typeof payload.cc === 'string' || Array.isArray(payload.cc)
      ? (payload.cc as string | string[])
      : undefined;
  const bcc =
    typeof payload.bcc === 'string' || Array.isArray(payload.bcc)
      ? (payload.bcc as string | string[])
      : undefined;
  const replyTo = typeof payload.reply_to === 'string' ? payload.reply_to.trim() : undefined;

  return {
    subject,
    html: wrapHtml(bodyHtml, subject),
    text: plainText || subject,
    fromName,
    overrideTo,
    cc,
    bcc,
    replyTo
  };
}

export function renderWebhookPayload(
  format: FormatKey,
  payload: Record<string, unknown>,
  now = formatTimestamp()
): RenderedEmail {
  switch (format) {
    case 'send':
      return renderWecomPayload(payload, now);
    case 'discord':
      return renderDiscordPayload(payload, now);
    case 'push':
      return renderPushPayload(payload, now);
  }
}

export function formatWebhookResponse(
  format: FormatKey,
  options: {
    ok: boolean;
    error?: string;
    messageId?: string;
    recipients?: string[];
    time?: string;
  }
): Record<string, unknown> {
  const time = options.time ?? formatTimestamp();
  if (format === 'send') {
    return options.ok
      ? { errcode: 0, errmsg: 'ok', message_id: options.messageId }
      : { errcode: 40003, errmsg: options.error || 'failed' };
  }
  if (format === 'discord') {
    return options.ok
      ? { code: 200, time, message_id: options.messageId }
      : { code: 400, message: options.error || 'failed', time };
  }
  return options.ok
    ? { ok: true, message_id: options.messageId, to: options.recipients, time }
    : { ok: false, error: options.error || 'failed', time };
}

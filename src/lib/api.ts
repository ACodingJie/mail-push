// API 服务：获取公开配置、Webhook 格式，并支持在线发送测试消息

export interface PublicConfig {
  email_domain: string;
  from_name: string;
  has_default_to: boolean;
  default_to_masked: string[];
  has_allowlist: boolean;
  require_token: boolean;
  require_token_for_custom_to: boolean;
  rate_limit: {
    burst_per_10s: number;
    sustained_per_60s: number;
  };
}

export interface WebhookFormat {
  key: 'send' | 'discord' | 'push';
  name: string;
  description: string;
  document_url: string;
  example: string;
}

export interface TestSendResult {
  ok: boolean;
  status: number;
  body: unknown;
}

export async function fetchPublicConfig(): Promise<PublicConfig | null> {
  try {
    const response = await fetch('/config');
    if (!response.ok) {
      throw new Error(`获取服务配置失败: ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    console.error('获取服务配置出错:', error);
    return null;
  }
}

export async function fetchWebhookFormats(): Promise<WebhookFormat[]> {
  try {
    const response = await fetch('/formats');
    if (!response.ok) {
      throw new Error(`获取 Webhook 格式失败: ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    console.error('获取 Webhook 格式出错:', error);
    return [];
  }
}

export function buildTestPayload(formatKey: WebhookFormat['key']): Record<string, unknown> {
  const timestamp = new Date().toLocaleString('zh-CN', { hour12: false });
  if (formatKey === 'send') {
    return {
      msgtype: 'markdown',
      markdown: {
        content: `### Mail Push 测试消息\n> 格式：**企业微信 Webhook**\n> 时间：${timestamp}\n> 通道：Cloudflare Email Service`
      }
    };
  }
  if (formatKey === 'discord') {
    return {
      username: 'Mail Push Test',
      embeds: [
        {
          title: 'Mail Push 测试消息（Discord 格式）',
          description: `如果你收到了这封邮件，说明 Cloudflare Workers + Email Service 推送通道工作正常。\n\n发送时间：${timestamp}`
        }
      ]
    };
  }
  return {
    title: 'Mail Push 通用 JSON 测试消息',
    format: 'markdown',
    content: `**测试推送成功**\n\n- 格式：\`/push\` 通用 JSON\n- 时间：${timestamp}\n- 通道：Cloudflare Email Service`
  };
}

export async function sendTestWebhook(
  webhookUrl: string,
  formatKey: WebhookFormat['key']
): Promise<TestSendResult> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(buildTestPayload(formatKey))
  });

  let body: unknown;
  const text = await response.text();
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }

  return {
    ok: response.ok,
    status: response.status,
    body
  };
}

import { authenticateAndResolveRecipients, parseRecipientList } from './auth';
import {
  detectFormatFromPayload,
  FORMATS,
  formatWebhookResponse,
  isFormatKey,
  renderWebhookPayload,
  type FormatKey
} from './formats';
import { formatTimestamp } from './html';
import { sendViaCloudflareEmail } from './mailer';
import { checkRateLimit } from './ratelimit';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Webhook-Token'
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

function getSendingDomain(fromEmail: string | undefined): string {
  if (!fromEmail) return '';
  const at = fromEmail.indexOf('@');
  return at !== -1 ? fromEmail.slice(at + 1) : '';
}

function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 1) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***${domain}`;
}

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

function isBlockedFormContentType(contentType: string): boolean {
  const normalized = contentType.toLowerCase();
  return (
    normalized.includes('application/x-www-form-urlencoded') ||
    normalized.includes('multipart/form-data')
  );
}

async function handleWebhook(
  request: Request,
  env: Env,
  explicitFormat: FormatKey | 'auto',
  dataParam: string | undefined
): Promise<Response> {
  const now = formatTimestamp();
  const clientIp =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  const contentType = request.headers.get('Content-Type') || '';
  const fallbackFormat: FormatKey = explicitFormat === 'auto' ? 'push' : explicitFormat;

  // 1. Block form-encoded automated vulnerability probes (e.g. AndroxGh0st)
  if (isBlockedFormContentType(contentType)) {
    console.warn(
      JSON.stringify({
        event: 'blocked_form_probe',
        content_type: contentType,
        path: new URL(request.url).pathname,
        ip: clientIp
      })
    );
    return jsonResponse(
      formatWebhookResponse(fallbackFormat, {
        ok: false,
        error: 'Unsupported Content-Type: form-encoded payloads are not accepted; use application/json or text/plain',
        time: now
      }),
      415
    );
  }

  // 2. Parse body (supports JSON and plain text on /webhook, /, and /push)
  let payload: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return jsonResponse(
        formatWebhookResponse(fallbackFormat, {
          ok: false,
          error: 'Empty request body',
          time: now
        }),
        400
      );
    }

    const looksLikeJson = contentType.toLowerCase().includes('application/json') || rawBody.trim().startsWith('{');

    if (looksLikeJson) {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonResponse(
          formatWebhookResponse(fallbackFormat, {
            ok: false,
            error: 'Request body must be a JSON object',
            time: now
          }),
          400
        );
      }
      payload = parsed as Record<string, unknown>;
    } else if (explicitFormat === 'auto' || explicitFormat === 'push') {
      payload = { content: rawBody };
    } else {
      return jsonResponse(
        formatWebhookResponse(explicitFormat, {
          ok: false,
          error: 'Invalid JSON body',
          time: now
        }),
        400
      );
    }
  } catch (err) {
    return jsonResponse(
      formatWebhookResponse(fallbackFormat, {
        ok: false,
        error: `Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`,
        time: now
      }),
      400
    );
  }

  const resolvedFormat: FormatKey =
    explicitFormat === 'auto' ? detectFormatFromPayload(payload) : explicitFormat;

  // 3. Enforce rate limiting before auth/sending
  const rateCheck = await checkRateLimit(env, clientIp);
  if (!rateCheck.allowed) {
    console.warn(
      JSON.stringify({
        event: 'rate_limit_exceeded',
        format: resolvedFormat,
        scope: rateCheck.scope ?? 'unknown',
        ip: clientIp,
        reason: rateCheck.reason
      })
    );
    return jsonResponse(
      formatWebhookResponse(resolvedFormat, {
        ok: false,
        error: rateCheck.reason || 'Rate limit exceeded',
        time: now
      }),
      429,
      rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : {}
    );
  }

  // 4. Resolve recipients and enforce token authentication
  const bodyTo =
    resolvedFormat === 'push' && (typeof payload.to === 'string' || Array.isArray(payload.to))
      ? (payload.to as string | string[])
      : undefined;

  const auth = await authenticateAndResolveRecipients(request, dataParam, env, bodyTo);
  if (!auth.ok) {
    console.warn(
      JSON.stringify({
        event: 'webhook_auth_failed',
        format: resolvedFormat,
        status: auth.status,
        ip: clientIp,
        reason: auth.message
      })
    );
    return jsonResponse(
      formatWebhookResponse(resolvedFormat, {
        ok: false,
        error: auth.message,
        time: now
      }),
      auth.status
    );
  }

  // 5. Render email content
  let rendered;
  try {
    rendered = renderWebhookPayload(resolvedFormat, payload, now);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      JSON.stringify({
        event: 'webhook_render_failed',
        format: resolvedFormat,
        ip: clientIp,
        error: message
      })
    );
    return jsonResponse(
      formatWebhookResponse(resolvedFormat, {
        ok: false,
        error: message,
        time: now
      }),
      400
    );
  }

  // 6. Deliver via Cloudflare Email Service
  const sendResult = await sendViaCloudflareEmail(env, auth.recipients, rendered);
  if (!sendResult.ok) {
    console.error(
      JSON.stringify({
        event: 'email_send_failed',
        format: resolvedFormat,
        recipients_count: auth.recipients.length,
        used_default_recipient: auth.usedDefaultRecipient,
        code: sendResult.code ?? null,
        status: sendResult.status,
        error: sendResult.message
      })
    );
    return jsonResponse(
      formatWebhookResponse(resolvedFormat, {
        ok: false,
        error: sendResult.message,
        time: now
      }),
      sendResult.status
    );
  }

  console.log(
    JSON.stringify({
      event: 'email_sent',
      format: resolvedFormat,
      message_id: sendResult.messageId,
      recipients_count: auth.recipients.length,
      used_default_recipient: auth.usedDefaultRecipient,
      ip: clientIp,
      subject: rendered.subject
    })
  );

  return jsonResponse(
    formatWebhookResponse(resolvedFormat, {
      ok: true,
      messageId: sendResult.messageId,
      recipients: auth.recipients,
      time: now
    }),
    200
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'mail-push',
        runtime: 'cloudflare-workers',
        email_domain: getSendingDomain(env.FROM_EMAIL),
        has_default_recipient: parseRecipientList(env.DEFAULT_TO).length > 0,
        require_token: isTruthyFlag(env.REQUIRE_TOKEN),
        routes: ['/webhook', '/send', '/discord', '/push'],
        rate_limit: {
          burst_per_10s: Number(env.RATE_LIMIT_BURST_MAX || '5'),
          sustained_per_60s: Number(env.RATE_LIMIT_MINUTE_MAX || '15')
        }
      });
    }

    if (request.method === 'GET' && pathname === '/config') {
      const defaults = parseRecipientList(env.DEFAULT_TO);
      const allowlist = parseRecipientList(env.ALLOWED_TO);
      return jsonResponse({
        email_domain: getSendingDomain(env.FROM_EMAIL),
        from_name: env.FROM_NAME || 'Mail Push',
        has_default_to: defaults.length > 0,
        default_to_masked: defaults.map(maskEmail),
        has_allowlist: allowlist.length > 0,
        require_token: isTruthyFlag(env.REQUIRE_TOKEN),
        require_token_for_custom_to: isTruthyFlag(env.REQUIRE_TOKEN_FOR_CUSTOM_TO),
        rate_limit: {
          burst_per_10s: Number(env.RATE_LIMIT_BURST_MAX || '5'),
          sustained_per_60s: Number(env.RATE_LIMIT_MINUTE_MAX || '15')
        }
      });
    }

    if (request.method === 'GET' && pathname === '/formats') {
      return jsonResponse(FORMATS);
    }

    // Root webhook endpoint (requires token when REQUIRE_TOKEN=true)
    if (request.method === 'POST' && pathname === '/') {
      return handleWebhook(request, env, 'auto', undefined);
    }

    const segments = pathname.split('/').filter(Boolean);
    if (request.method === 'POST' && (segments.length === 1 || segments.length === 2)) {
      const [first, second] = segments;

      // Dedicated /webhook and /webhook/:data route (auto-detects WeCom, Discord, JSON, plain text)
      if (first === 'webhook') {
        return handleWebhook(request, env, 'auto', second);
      }

      if (isFormatKey(first)) {
        return handleWebhook(request, env, first, second);
      }

      // Single path segment (e.g. POST /<token> or POST /<base64(email|token)>) -> auto-detect format
      if (segments.length === 1) {
        return handleWebhook(request, env, 'auto', first);
      }

      return jsonResponse(
        {
          error: `Format '${first}' not found`,
          supported_formats: ['webhook', ...FORMATS.map((f) => f.key)],
          time: formatTimestamp()
        },
        404
      );
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  }
} satisfies ExportedHandler<Env>;

import { isValidEmail, parseRecipientList } from './auth';
import type { RenderedEmail } from './formats';

export interface SendMailOutcome {
  ok: true;
  messageId: string;
}

export interface SendMailFailure {
  ok: false;
  status: number;
  code?: string;
  message: string;
}

function getErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

export async function sendViaCloudflareEmail(
  env: Env,
  recipients: string[],
  rendered: RenderedEmail
): Promise<SendMailOutcome | SendMailFailure> {
  const fromEmail = env.FROM_EMAIL?.trim();
  if (!fromEmail || !isValidEmail(fromEmail)) {
    return {
      ok: false,
      status: 500,
      message: 'Server is missing a valid FROM_EMAIL configuration'
    };
  }

  const fromName = rendered.fromName || env.FROM_NAME?.trim() || 'Mail Push';
  const cc = parseRecipientList(rendered.cc).filter(isValidEmail);
  const bcc = parseRecipientList(rendered.bcc).filter(isValidEmail);
  const replyTo = rendered.replyTo && isValidEmail(rendered.replyTo) ? rendered.replyTo : undefined;

  const message: EmailMessageBuilder = {
    from: { email: fromEmail, name: fromName },
    to: recipients.length === 1 ? recipients[0] : recipients,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    ...(cc.length > 0 ? { cc } : {}),
    ...(bcc.length > 0 ? { bcc } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(rendered.attachments && rendered.attachments.length > 0
      ? { attachments: rendered.attachments }
      : {})
  };

  try {
    const result = await env.EMAIL.send(message);
    return {
      ok: true,
      messageId: result.messageId
    };
  } catch (err) {
    const code = getErrorCode(err);
    const rawMessage = err instanceof Error ? err.message : String(err);

    if (code === 'E_RECIPIENT_PLAN_RESTRICTED') {
      return {
        ok: false,
        status: 403,
        code,
        message:
          'Recipient is not a verified destination address. Verify this address in Cloudflare Email Routing/Service or upgrade to Workers Paid.'
      };
    }

    if (code === 'E_DAILY_LIMIT_EXCEEDED') {
      return {
        ok: false,
        status: 429,
        code,
        message: 'Cloudflare Email Service daily sending limit exceeded'
      };
    }

    return {
      ok: false,
      status: 502,
      code,
      message: `Failed to send email via Cloudflare Email Service: ${rawMessage}`
    };
  }
}

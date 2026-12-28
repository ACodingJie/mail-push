const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AuthResult {
  ok: true;
  recipients: string[];
  usedDefaultRecipient: boolean;
}

export interface AuthError {
  ok: false;
  status: number;
  message: string;
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function parseRecipientList(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : raw.split(/[,;]/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      result.push(trimmed);
    }
  }
  return result;
}

function tryDecodeUrlSafeBase64(input: string): string | null {
  if (!input || !/^[A-Za-z0-9\-_=]+$/.test(input)) {
    return null;
  }
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    return null;
  }
}

async function sha256(value: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
}

export async function timingSafeEqualString(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256(a), sha256(b)]);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(hashA, hashB);
  }
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

function extractHeaderToken(request: Request): string | null {
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) return match[1].trim();
  }
  const customHeader = request.headers.get('X-Webhook-Token');
  if (customHeader) return customHeader.trim();
  return null;
}

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

export async function authenticateAndResolveRecipients(
  request: Request,
  pathData: string | undefined,
  env: Env,
  bodyRecipients?: string | string[]
): Promise<AuthResult | AuthError> {
  const expectedToken = env.WEBHOOK_TOKEN?.trim() || '';
  const requireToken = isTruthyFlag(env.REQUIRE_TOKEN);
  const requireTokenForCustomTo = isTruthyFlag(env.REQUIRE_TOKEN_FOR_CUSTOM_TO);

  const url = new URL(request.url);
  const queryToken = url.searchParams.get('token')?.trim() || null;
  const queryTo = url.searchParams.get('to')?.trim() || undefined;
  const headerToken = extractHeaderToken(request);

  let suppliedToken: string | null = headerToken || queryToken;
  let explicitToRaw: string | string[] | undefined = bodyRecipients ?? queryTo;

  const decodedPathParam = pathData ? decodeURIComponent(pathData).trim() : '';

  if (decodedPathParam) {
    // 1. Direct email list in path (e.g. /send/user@example.com)
    const directEmails = parseRecipientList(decodedPathParam);
    if (directEmails.length > 0 && directEmails.every(isValidEmail)) {
      explicitToRaw = explicitToRaw ?? decodedPathParam;
    } else if (expectedToken && !suppliedToken && (await timingSafeEqualString(decodedPathParam, expectedToken))) {
      // 2. Direct raw token in path
      suppliedToken = decodedPathParam;
    } else {
      // 3. URL-safe Base64 decoding: supports `email|token`, `email`, or `token`
      const decoded = tryDecodeUrlSafeBase64(decodedPathParam);
      if (decoded !== null) {
        const sepIndex = decoded.indexOf('|');
        if (sepIndex !== -1) {
          const emailPart = decoded.slice(0, sepIndex).trim();
          const tokenPart = decoded.slice(sepIndex + 1).trim();
          if (emailPart && !explicitToRaw) {
            explicitToRaw = emailPart;
          }
          if (tokenPart && !suppliedToken) {
            suppliedToken = tokenPart;
          }
        } else {
          const decodedEmails = parseRecipientList(decoded);
          if (decodedEmails.length > 0 && decodedEmails.every(isValidEmail)) {
            explicitToRaw = explicitToRaw ?? decoded;
          } else if (!suppliedToken) {
            suppliedToken = decoded.trim();
          }
        }
      } else if (!suppliedToken) {
        suppliedToken = decodedPathParam;
      }
    }
  }

  const defaultRecipients = parseRecipientList(env.DEFAULT_TO);
  const explicitRecipients = parseRecipientList(explicitToRaw);
  const usedDefaultRecipient = explicitRecipients.length === 0;
  const resolved = usedDefaultRecipient ? defaultRecipients : explicitRecipients;

  const needTokenCheck =
    requireToken || (!usedDefaultRecipient && requireTokenForCustomTo);

  if (needTokenCheck) {
    if (!expectedToken) {
      return {
        ok: false,
        status: 500,
        message: 'Server requires token auth but WEBHOOK_TOKEN secret is not configured'
      };
    }
    if (!suppliedToken || !(await timingSafeEqualString(suppliedToken, expectedToken))) {
      return {
        ok: false,
        status: 401,
        message: 'Unauthorized: invalid or missing webhook token'
      };
    }
  } else if (suppliedToken && expectedToken) {
    // Even in tokenless mode, if caller explicitly passed a wrong token, reject cleanly
    const matches = await timingSafeEqualString(suppliedToken, expectedToken);
    if (!matches) {
      return {
        ok: false,
        status: 401,
        message: 'Unauthorized: invalid webhook token'
      };
    }
  }

  if (resolved.length === 0) {
    return {
      ok: false,
      status: 400,
      message: 'No recipient email specified and DEFAULT_TO is not configured'
    };
  }

  for (const email of resolved) {
    if (!isValidEmail(email)) {
      return {
        ok: false,
        status: 400,
        message: `Invalid recipient email address: ${email}`
      };
    }
  }

  const allowlist = parseRecipientList(env.ALLOWED_TO);
  if (allowlist.length > 0) {
    const allowedSet = new Set(allowlist.map((addr) => addr.toLowerCase()));
    const disallowed = resolved.filter((addr) => !allowedSet.has(addr.toLowerCase()));
    if (disallowed.length > 0) {
      return {
        ok: false,
        status: 403,
        message: `Recipient not allowed by ALLOWED_TO policy: ${disallowed.join(', ')}`
      };
    }
  }

  return {
    ok: true,
    recipients: resolved,
    usedDefaultRecipient
  };
}

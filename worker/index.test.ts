import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/index.js';

interface CapturedCall {
  message: EmailMessageBuilder;
}

function createLimiter(limit: number): RateLimit {
  const counts = new Map<string, number>();
  return {
    limit: async ({ key }: { key: string }) => {
      const current = counts.get(key) ?? 0;
      if (current >= limit) {
        return { success: false };
      }
      counts.set(key, current + 1);
      return { success: true };
    }
  } as unknown as RateLimit;
}

function createMockEnv(overrides: Partial<Env> = {}): { env: Env; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const baseEnv: Env = {
    FROM_EMAIL: 'notify@example.com',
    FROM_NAME: 'Mail Push',
    DEFAULT_TO: 'recipient@example.com',
    ALLOWED_TO: '',
    REQUIRE_TOKEN: 'false',
    REQUIRE_TOKEN_FOR_CUSTOM_TO: 'false',
    RATE_LIMIT_BURST_MAX: '5',
    RATE_LIMIT_MINUTE_MAX: '15',
    WEBHOOK_TOKEN: 'super-secret-token-123',
    RATE_LIMIT_BURST: createLimiter(5),
    RATE_LIMIT_MINUTE: createLimiter(15),
    EMAIL: {
      send: async (msg: EmailMessage | EmailMessageBuilder) => {
        calls.push({ message: msg as EmailMessageBuilder });
        return { messageId: '<test-msg-id@example.com>' };
      }
    } as unknown as SendEmail,
    ASSETS: {
      fetch: async () => new Response('<html>asset</html>', { headers: { 'Content-Type': 'text/html' } })
    } as unknown as Fetcher
  };
  return { env: { ...baseEnv, ...overrides }, calls };
}

function urlSafeBase64(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

test('GET / returns static asset HTML while GET /health returns rate limit metadata', async () => {
  const { env } = createMockEnv();

  const rootGet = await worker.fetch(new Request('https://mail-push.example.com/'), env);
  assert.equal(rootGet.status, 200);
  assert.match(await rootGet.text(), /<html>asset<\/html>/);

  const healthRes = await worker.fetch(new Request('https://mail-push.example.com/health'), env);
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as {
    ok: boolean;
    require_token: boolean;
    rate_limit: { burst_per_10s: number; sustained_per_60s: number };
  };
  assert.equal(health.ok, true);
  assert.equal(health.require_token, false);
  assert.equal(health.rate_limit.burst_per_10s, 5);
  assert.equal(health.rate_limit.sustained_per_60s, 15);
});

test('POST / (root default webhook) works without token and auto-detects WeCom, Discord, JSON, and plain text', async () => {
  const { env, calls } = createMockEnv();

  // 1. WeCom auto-detect
  const wecomRes = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: 'Root WeCom Hello' } })
    }),
    env
  );
  assert.equal(wecomRes.status, 200);
  const wecomBody = (await wecomRes.json()) as { errcode: number };
  assert.equal(wecomBody.errcode, 0);
  assert.equal(calls[0].message.to, 'recipient@example.com');

  // 2. Discord auto-detect
  const discordRes = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'RootBot',
        embeds: [{ title: 'Root Discord', description: 'Auto detected' }]
      })
    }),
    env
  );
  assert.equal(discordRes.status, 200);
  const discordBody = (await discordRes.json()) as { code: number };
  assert.equal(discordBody.code, 200);
  assert.equal(calls[1].message.subject, '[RootBot] Root Discord');

  // 3. Plain text on root
  const textRes = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'CPU usage reached 95% on node-1'
    }),
    env
  );
  assert.equal(textRes.status, 200);
  assert.equal(calls[2].message.subject, 'CPU usage reached 95% on node-1');
});

test('POST /send without token delivers directly to DEFAULT_TO', async () => {
  const { env, calls } = createMockEnv();
  const res = await worker.fetch(
    new Request('https://mail-push.example.com/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgtype: 'markdown',
        markdown: { content: '### Alert\n**Disk** usage 95%' }
      })
    }),
    env
  );
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].message.to, 'recipient@example.com');
  assert.match(calls[0].message.html || '', /<strong>Disk<\/strong>/);
});

test('POST /send/:email and /send/:base64(email|token) route to custom recipient', async () => {
  const { env, calls } = createMockEnv();

  const directRes = await worker.fetch(
    new Request('https://mail-push.example.com/send/custom@example.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: 'Direct email path' } })
    }),
    env
  );
  assert.equal(directRes.status, 200);
  assert.equal(calls[0].message.to, 'custom@example.com');

  const encoded = urlSafeBase64('custom@example.com|super-secret-token-123');
  const legacyRes = await worker.fetch(
    new Request(`https://mail-push.example.com/send/${encoded}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: 'Legacy encoded path' } })
    }),
    env
  );
  assert.equal(legacyRes.status, 200);
  assert.equal(calls[1].message.to, 'custom@example.com');
});

test('Rate limiter rejects requests exceeding burst threshold with HTTP 429', async () => {
  const { env, calls } = createMockEnv({
    RATE_LIMIT_BURST: createLimiter(2),
    RATE_LIMIT_BURST_MAX: '2'
  });

  for (let i = 0; i < 2; i++) {
    const okRes = await worker.fetch(
      new Request('https://mail-push.example.com/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ title: `Msg ${i}`, content: 'hello' })
      }),
      env
    );
    assert.equal(okRes.status, 200);
  }

  const blockedRes = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify({ title: 'Msg 3', content: 'should be limited' })
    }),
    env
  );
  assert.equal(blockedRes.status, 429);
  assert.equal(blockedRes.headers.get('Retry-After'), '10');
  assert.equal(calls.length, 2);
});

test('Maps E_RECIPIENT_PLAN_RESTRICTED to HTTP 403', async () => {
  const restrictedError = Object.assign(new Error('Recipient restricted'), {
    code: 'E_RECIPIENT_PLAN_RESTRICTED'
  });
  const { env } = createMockEnv({
    EMAIL: {
      send: async () => {
        throw restrictedError;
      }
    } as unknown as SendEmail
  });
  const res = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test', content: 'Hello', to: 'unverified@example.com' })
    }),
    env
  );
  assert.equal(res.status, 403);
  const body = (await res.json()) as { ok: boolean; error: string };
  assert.equal(body.ok, false);
  assert.match(body.error, /verified destination address/i);
});

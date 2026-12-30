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
    REQUIRE_TOKEN: 'true',
    REQUIRE_TOKEN_FOR_CUSTOM_TO: 'true',
    RATE_LIMIT_BURST_MAX: '5',
    RATE_LIMIT_MINUTE_MAX: '15',
    WEBHOOK_TOKEN: 'webhook',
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

test('GET / returns static asset HTML and /health reports require_token=true', async () => {
  const { env } = createMockEnv();

  const rootGet = await worker.fetch(new Request('https://mail-push.example.com/'), env);
  assert.equal(rootGet.status, 200);
  assert.match(await rootGet.text(), /<html>asset<\/html>/);

  const healthRes = await worker.fetch(new Request('https://mail-push.example.com/health'), env);
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as { ok: boolean; require_token: boolean };
  assert.equal(health.ok, true);
  assert.equal(health.require_token, true);
});

test('Blocks form-encoded scanner probes (e.g. AndroxGh0st) with HTTP 415 on / and /webhook', async () => {
  const { env, calls } = createMockEnv();
  const rootProbe = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: '0x%5B%5D=androxgh0st'
    }),
    env
  );
  assert.equal(rootProbe.status, 415);

  const webhookProbe = await worker.fetch(
    new Request('https://mail-push.example.com/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'need_fuck=yes'
    }),
    env
  );
  assert.equal(webhookProbe.status, 415);
  assert.equal(calls.length, 0);
});

test('Rejects unauthenticated POST / and wrong path tokens with HTTP 401', async () => {
  const { env, calls } = createMockEnv();

  const rootRes = await worker.fetch(
    new Request('https://mail-push.example.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'No Token', content: 'blocked' })
    }),
    env
  );
  assert.equal(rootRes.status, 401);

  const wrongPath = await worker.fetch(
    new Request('https://mail-push.example.com/wrong-secret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Wrong Path', content: 'blocked' })
    }),
    env
  );
  assert.equal(wrongPath.status, 401);
  assert.equal(calls.length, 0);
});

test('POST /webhook (when WEBHOOK_TOKEN=webhook) auto-detects WeCom, Discord, JSON, and plain text to DEFAULT_TO', async () => {
  const { env, calls } = createMockEnv();

  const wecomRes = await worker.fetch(
    new Request('https://mail-push.example.com/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'markdown', markdown: { content: '### Alert\n**Disk** 95%' } })
    }),
    env
  );
  assert.equal(wecomRes.status, 200);
  const wecomBody = (await wecomRes.json()) as { errcode: number };
  assert.equal(wecomBody.errcode, 0);
  assert.equal(calls[0].message.to, 'recipient@example.com');
  assert.match(calls[0].message.html || '', /<strong>Disk<\/strong>/);

  const discordRes = await worker.fetch(
    new Request('https://mail-push.example.com/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'MonitorBot',
        embeds: [{ title: 'Service Up', description: 'Recovered' }]
      })
    }),
    env
  );
  assert.equal(discordRes.status, 200);
  assert.equal(calls[1].message.subject, '[MonitorBot] Service Up');

  const textRes = await worker.fetch(
    new Request('https://mail-push.example.com/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'Plain text via /webhook'
    }),
    env
  );
  assert.equal(textRes.status, 200);
  assert.equal(calls[2].message.subject, 'Plain text via /webhook');
});

test('POST /webhook?to=... and POST /<base64(email|webhook)> route to custom recipient', async () => {
  const { env, calls } = createMockEnv();

  const queryRes = await worker.fetch(
    new Request('https://mail-push.example.com/webhook?to=custom@example.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Custom Query', content: 'Hello' })
    }),
    env
  );
  assert.equal(queryRes.status, 200);
  assert.equal(calls[0].message.to, 'custom@example.com');

  const encoded = urlSafeBase64('custom@example.com|webhook');
  const encodedRes = await worker.fetch(
    new Request(`https://mail-push.example.com/${encoded}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Custom Base64', content: 'Hello' })
    }),
    env
  );
  assert.equal(encodedRes.status, 200);
  assert.equal(calls[1].message.to, 'custom@example.com');
});

test('Rate limiter rejects requests exceeding burst threshold with HTTP 429', async () => {
  const { env, calls } = createMockEnv({
    RATE_LIMIT_BURST: createLimiter(2),
    RATE_LIMIT_BURST_MAX: '2'
  });

  for (let i = 0; i < 2; i++) {
    const okRes = await worker.fetch(
      new Request('https://mail-push.example.com/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ title: `Msg ${i}`, content: 'hello' })
      }),
      env
    );
    assert.equal(okRes.status, 200);
  }

  const blockedRes = await worker.fetch(
    new Request('https://mail-push.example.com/webhook', {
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

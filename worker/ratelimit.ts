export interface RateLimitResult {
  allowed: boolean;
  reason?: string;
  retryAfterSeconds?: number;
  scope?: 'burst_ip' | 'burst_global' | 'minute_ip' | 'minute_global';
}

export async function checkRateLimit(env: Env, clientIp: string): Promise<RateLimitResult> {
  const safeIp = clientIp || 'unknown';

  // 1. 10-second burst guard (per-IP + global)
  if (env.RATE_LIMIT_BURST) {
    const [ipBurst, globalBurst] = await Promise.all([
      env.RATE_LIMIT_BURST.limit({ key: `ip:${safeIp}` }),
      env.RATE_LIMIT_BURST.limit({ key: 'global:default' })
    ]);

    if (!ipBurst.success) {
      return {
        allowed: false,
        scope: 'burst_ip',
        retryAfterSeconds: 10,
        reason: `Rate limit exceeded: too many requests from your IP (max ${env.RATE_LIMIT_BURST_MAX || '5'} per 10s)`
      };
    }
    if (!globalBurst.success) {
      return {
        allowed: false,
        scope: 'burst_global',
        retryAfterSeconds: 10,
        reason: `Rate limit exceeded: service burst limit reached (max ${env.RATE_LIMIT_BURST_MAX || '5'} per 10s)`
      };
    }
  }

  // 2. 60-second sustained guard (per-IP + global)
  if (env.RATE_LIMIT_MINUTE) {
    const [ipMinute, globalMinute] = await Promise.all([
      env.RATE_LIMIT_MINUTE.limit({ key: `ip:${safeIp}` }),
      env.RATE_LIMIT_MINUTE.limit({ key: 'global:default' })
    ]);

    if (!ipMinute.success) {
      return {
        allowed: false,
        scope: 'minute_ip',
        retryAfterSeconds: 60,
        reason: `Rate limit exceeded: too many requests from your IP (max ${env.RATE_LIMIT_MINUTE_MAX || '15'} per minute)`
      };
    }
    if (!globalMinute.success) {
      return {
        allowed: false,
        scope: 'minute_global',
        retryAfterSeconds: 60,
        reason: `Rate limit exceeded: service minute limit reached (max ${env.RATE_LIMIT_MINUTE_MAX || '15'} per minute)`
      };
    }
  }

  return { allowed: true };
}

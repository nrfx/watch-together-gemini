export type RateLimitRule = {
  max: number;
  windowMs: number;
};

export const CHAT_RATE_LIMITS = {
  'chat:send': { max: 12, windowMs: 10_000 },
  'reaction:send': { max: 10, windowMs: 5_000 },
  'chat:typing': { max: 10, windowMs: 5_000 },
} as const satisfies Record<string, RateLimitRule>;

export class SocketRateLimiter {
  readonly #buckets = new Map<string, number[]>();
  readonly #nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.#nowFn = nowFn;
  }

  consume(key: string, rule: RateLimitRule): boolean {
    const now = this.#nowFn();
    const cutoff = now - rule.windowMs;
    const prev = this.#buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);
    if (active.length >= rule.max) {
      this.#buckets.set(key, active);
      return false;
    }
    active.push(now);
    this.#buckets.set(key, active);
    return true;
  }

  clearPrefix(prefix: string): void {
    for (const key of this.#buckets.keys()) {
      if (key.startsWith(prefix)) {
        this.#buckets.delete(key);
      }
    }
  }
}

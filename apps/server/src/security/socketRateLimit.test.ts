import { describe, expect, it } from 'vitest';
import { SocketRateLimiter } from './socketRateLimit.js';

describe('SocketRateLimiter', () => {
  it('allows events up to limit, blocks excess, and resets after window expires', () => {
    let now = 1_000;
    const limiter = new SocketRateLimiter(() => now);
    const rule = { max: 3, windowMs: 1_000 };

    expect(limiter.consume('sock1:chat:send', rule)).toBe(true);
    expect(limiter.consume('sock1:chat:send', rule)).toBe(true);
    expect(limiter.consume('sock1:chat:send', rule)).toBe(true);
    expect(limiter.consume('sock1:chat:send', rule)).toBe(false);

    // Separate socket key is independent.
    expect(limiter.consume('sock2:chat:send', rule)).toBe(true);

    now += 1_001;
    expect(limiter.consume('sock1:chat:send', rule)).toBe(true);

    limiter.clearPrefix('sock1:');
    expect(limiter.consume('sock1:chat:send', rule)).toBe(true);
  });
});

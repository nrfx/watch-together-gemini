import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('returns safe defaults including trustProxy: false and stickersDir', () => {
    const cfg = loadConfig({});
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.port).toBe(3000);
    expect(cfg.trustProxy).toBe(false);
    expect(cfg.stickersDir).toMatch(/stickers$/);
  });

  it('enables trustProxy for "true" and "1", disables otherwise, and respects STICKERS_DIR', () => {
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'TRUE' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(loadConfig({ STICKERS_DIR: '/custom/stickers' }).stickersDir).toBe('/custom/stickers');
  });
});

import { describe, expect, it } from 'vitest';
import { MAX_STICKER_BYTES, validateStickerBuffer } from './fileValidation.js';

// Minimal valid 1x1 transparent PNG.
const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// Minimal valid 1x1 VP8L WebP.
const VALID_WEBP = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
);

describe('validateStickerBuffer (magic bytes & size)', () => {
  it('accepts valid PNG and WebP buffers', async () => {
    expect(await validateStickerBuffer(VALID_PNG)).toEqual({
      ok: true,
      mimeType: 'image/png',
      ext: 'png',
    });
    expect(await validateStickerBuffer(VALID_WEBP)).toEqual({
      ok: true,
      mimeType: 'image/webp',
      ext: 'webp',
    });
  });

  it('rejects empty buffer with 400', async () => {
    expect(await validateStickerBuffer(Buffer.alloc(0))).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it('rejects SVG, HTML, and EXE content disguised as PNG with 400', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const html = Buffer.from('<!doctype html><html><body>hi</body></html>');
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

    for (const payload of [svg, html, exe, jpeg]) {
      expect(await validateStickerBuffer(payload)).toMatchObject({
        ok: false,
        status: 400,
      });
    }
  });

  it('rejects files larger than 512 KB with 413', async () => {
    const oversized = Buffer.concat([
      VALID_PNG,
      Buffer.alloc(MAX_STICKER_BYTES - VALID_PNG.length + 1),
    ]);
    expect(await validateStickerBuffer(oversized)).toMatchObject({
      ok: false,
      status: 413,
    });
  });
});

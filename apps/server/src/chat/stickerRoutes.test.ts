import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { MAX_STICKER_BYTES } from '../security/fileValidation.js';

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const VALID_WEBP = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
);

function buildMultipart(filename: string, contentType: string, body: Buffer) {
  const boundary = '----wtTestBoundary123456';
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, body, tail]),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
  };
}

describe('stickerRoutes integration', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function makeApp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-sticker-int-'));
    tempDirs.push(dir);
    const app = await buildApp({
      host: '127.0.0.1',
      port: 0,
      sqlitePath: ':memory:',
      corsOrigin: undefined,
      maxParticipantsDefault: 2,
      webDistDir: '/tmp/nonexistent-web-dist',
      trustProxy: false,
      stickersDir: dir,
    });
    const roomRes = await app.fastify.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {},
    });
    const { roomId } = roomRes.json() as { roomId: string };
    return { app, roomId };
  }

  it('uploads valid PNG and WebP stickers and serves them with nosniff', async () => {
    const { app, roomId } = await makeApp();

    const pngReq = buildMultipart('cat.png', 'image/png', VALID_PNG);
    const pngRes = await app.fastify.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/stickers`,
      ...pngReq,
    });
    expect(pngRes.statusCode).toBe(201);
    const pngBody = pngRes.json() as { ok: true; sticker: { url: string; mimeType: string } };
    expect(pngBody.sticker.mimeType).toBe('image/png');
    expect(pngBody.sticker.url).toMatch(/^\/api\/stickers\/[0-9a-f-]+\.png$/);

    const fetchRes = await app.fastify.inject({
      method: 'GET',
      url: pngBody.sticker.url,
    });
    expect(fetchRes.statusCode).toBe(200);
    expect(fetchRes.headers['content-type']).toBe('image/png');
    expect(fetchRes.headers['x-content-type-options']).toBe('nosniff');

    const webpReq = buildMultipart('anim.webp', 'image/webp', VALID_WEBP);
    const webpRes = await app.fastify.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/stickers`,
      ...webpReq,
    });
    expect(webpRes.statusCode).toBe(201);

    const listRes = await app.fastify.inject({
      method: 'GET',
      url: `/api/rooms/${roomId}/stickers`,
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { stickers: unknown[] }).stickers).toHaveLength(2);

    await app.fastify.close();
  });

  it('rejects fake SVG/HTML renamed to .png (400), oversized PNG (413), and invalid filename (400)', async () => {
    const { app, roomId } = await makeApp();

    const svgReq = buildMultipart(
      'evil.png',
      'image/png',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    );
    const svgRes = await app.fastify.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/stickers`,
      ...svgReq,
    });
    expect(svgRes.statusCode).toBe(400);

    const bigPng = Buffer.concat([
      VALID_PNG,
      Buffer.alloc(MAX_STICKER_BYTES - VALID_PNG.length + 10),
    ]);
    const bigReq = buildMultipart('huge.png', 'image/png', bigPng);
    const bigRes = await app.fastify.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/stickers`,
      ...bigReq,
    });
    expect(bigRes.statusCode).toBe(413);

    const traversalRes = await app.fastify.inject({
      method: 'GET',
      url: '/api/stickers/not-a-valid-uuid.png',
    });
    expect(traversalRes.statusCode).toBe(400);

    await app.fastify.close();
  });
});

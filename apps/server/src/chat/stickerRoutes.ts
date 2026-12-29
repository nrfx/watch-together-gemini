import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { roomIdParamSchema } from '@watch-together/shared';
import type { RoomManager } from '../rooms/roomManager.js';
import { verifyPassword } from '../security/password.js';
import { MAX_STICKER_BYTES, validateStickerBuffer } from '../security/fileValidation.js';
import type { ChatRepository } from './chatRepository.js';

const STICKER_FILENAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|webp)$/i;

function sanitizeLabel(rawFilename: string | undefined): string {
  const base = rawFilename ? path.basename(rawFilename, path.extname(rawFilename)) : 'Стикер';
  const cleaned = base.replace(/[^\p{L}\p{N}\s_-]+/gu, '').trim().slice(0, 48);
  return cleaned || 'Стикер';
}

async function authorizeRoomAccess(
  manager: RoomManager,
  roomId: string,
  headerPassword: string | string[] | undefined,
): Promise<{ ok: true } | { ok: false; status: 401 | 404; error: string }> {
  const record = manager.getPasswordHash(roomId);
  if (!record.exists) {
    return { ok: false, status: 404, error: 'Комната не найдена.' };
  }
  if (!record.passwordHash) {
    return { ok: true };
  }
  const raw = Array.isArray(headerPassword) ? headerPassword[0] : headerPassword;
  const password = typeof raw === 'string' ? raw : '';
  const valid = password ? await verifyPassword(password, record.passwordHash) : false;
  if (!valid) {
    return { ok: false, status: 401, error: 'Неверный пароль комнаты.' };
  }
  return { ok: true };
}

export async function registerStickerRoutes(
  fastify: FastifyInstance,
  deps: {
    manager: RoomManager;
    chatRepo: ChatRepository;
    stickersDir: string;
  },
): Promise<void> {
  await fs.mkdir(deps.stickersDir, { recursive: true });

  fastify.get('/api/rooms/:roomId/stickers', async (request, reply) => {
    const paramsParsed = roomIdParamSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.status(400).send({
        ok: false,
        error: paramsParsed.error.issues[0]?.message ?? 'Некорректный код комнаты.',
      });
    }

    const auth = await authorizeRoomAccess(
      deps.manager,
      paramsParsed.data.roomId,
      request.headers['x-room-password'],
    );
    if (!auth.ok) {
      return reply.status(auth.status).send({ ok: false, error: auth.error });
    }

    const stickers = deps.chatRepo.listCustomStickers(paramsParsed.data.roomId);
    return { ok: true, stickers };
  });

  fastify.post(
    '/api/rooms/:roomId/stickers',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const paramsParsed = roomIdParamSchema.safeParse(request.params);
      if (!paramsParsed.success) {
        return reply.status(400).send({
          ok: false,
          error: paramsParsed.error.issues[0]?.message ?? 'Некорректный код комнаты.',
        });
      }

      const auth = await authorizeRoomAccess(
        deps.manager,
        paramsParsed.data.roomId,
        request.headers['x-room-password'],
      );
      if (!auth.ok) {
        return reply.status(auth.status).send({ ok: false, error: auth.error });
      }

      let filePart;
      try {
        filePart = await request.file({ limits: { fileSize: MAX_STICKER_BYTES, files: 1 } });
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'FST_REQ_FILE_TOO_LARGE') {
          return reply.status(413).send({
            ok: false,
            error: 'Размер стикера не должен превышать 512 КБ.',
          });
        }
        return reply.status(400).send({
          ok: false,
          error: 'Не удалось прочитать загружаемый файл.',
        });
      }

      if (!filePart) {
        return reply.status(400).send({
          ok: false,
          error: 'Выберите PNG или WebP файл.',
        });
      }

      let buffer: Buffer;
      try {
        buffer = await filePart.toBuffer();
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'FST_REQ_FILE_TOO_LARGE') {
          return reply.status(413).send({
            ok: false,
            error: 'Размер стикера не должен превышать 512 КБ.',
          });
        }
        return reply.status(400).send({
          ok: false,
          error: 'Не удалось прочитать содержимое файла.',
        });
      }

      if (filePart.file.truncated) {
        return reply.status(413).send({
          ok: false,
          error: 'Размер стикера не должен превышать 512 КБ.',
        });
      }

      const validated = await validateStickerBuffer(buffer);
      if (!validated.ok) {
        return reply.status(validated.status).send({
          ok: false,
          error: validated.error,
        });
      }

      const id = randomUUID();
      const filename = `${id}.${validated.ext}`;
      const targetPath = path.join(deps.stickersDir, filename);
      await fs.writeFile(targetPath, buffer);

      const sticker = deps.chatRepo.createCustomSticker({
        id,
        roomId: paramsParsed.data.roomId,
        filename,
        mimeType: validated.mimeType,
        sizeBytes: buffer.length,
        label: sanitizeLabel(filePart.filename),
      });

      return reply.status(201).send({ ok: true, sticker });
    },
  );

  fastify.get('/api/stickers/:filename', async (request, reply) => {
    const filename = (request.params as { filename?: string }).filename ?? '';
    if (!STICKER_FILENAME_RE.test(filename)) {
      return reply.status(400).send({ ok: false, error: 'Некорректное имя файла.' });
    }

    const record = deps.chatRepo.findCustomStickerByFilename(filename);
    if (!record) {
      return reply.status(404).send({ ok: false, error: 'Стикер не найден.' });
    }

    const resolvedBase = path.resolve(deps.stickersDir);
    const targetPath = path.resolve(resolvedBase, record.filename);
    if (!targetPath.startsWith(resolvedBase + path.sep)) {
      return reply.status(400).send({ ok: false, error: 'Некорректный путь.' });
    }

    let data: Buffer;
    try {
      data = await fs.readFile(targetPath);
    } catch {
      return reply.status(404).send({ ok: false, error: 'Файл стикера не найден.' });
    }

    return reply
      .header('Content-Type', record.mimeType)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(data);
  });
}

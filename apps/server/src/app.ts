import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@watch-together/shared';
import type { ServerConfig } from './config.js';
import { openSqliteDatabase } from './db/sqlite.js';
import { runMigrations } from './db/migrations.js';
import { RoomRepository } from './rooms/roomRepository.js';
import { RoomManager } from './rooms/roomManager.js';
import { registerRoomRoutes } from './rooms/roomRoutes.js';
import { ChatRepository } from './chat/chatRepository.js';
import { registerStickerRoutes } from './chat/stickerRoutes.js';
import { MAX_STICKER_BYTES } from './security/fileValidation.js';
import { registerSocketHandlers } from './sync/socketHandlers.js';

export async function buildApp(config: ServerConfig) {
  const fastify = Fastify({ logger: true, trustProxy: config.trustProxy });

  await fastify.register(helmet, {
    // Full CSP for YouTube/VK/Rutube is finalized in Stage 5; Stage 1 immediately enforces
    // Referrer-Policy: strict-origin-when-cross-origin (required for YouTube Error 153)
    // without breaking plain HTTP LAN testing on phones via upgrade-insecure-requests.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  await fastify.register(cors, {
    origin: config.corsOrigin ? config.corsOrigin.split(',').map((s) => s.trim()) : true,
  });

  await fastify.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
    allowList: (req) => !req.url.startsWith('/api/'),
  });

  await fastify.register(multipart, {
    limits: {
      fileSize: MAX_STICKER_BYTES,
      files: 1,
    },
  });

  const db = openSqliteDatabase(config.sqlitePath);
  runMigrations(db);
  const repository = new RoomRepository(db);
  const manager = new RoomManager(repository);
  const chatRepo = new ChatRepository(db);

  await registerRoomRoutes(fastify, { repository, manager });
  await registerStickerRoutes(fastify, {
    manager,
    chatRepo,
    stickersDir: config.stickersDir,
  });

  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    { roomId?: string; clientId?: string }
  >(fastify.server, {
    path: '/socket.io',
    cors: {
      origin: config.corsOrigin ? config.corsOrigin.split(',').map((s) => s.trim()) : true,
    },
  });

  registerSocketHandlers(io, manager, chatRepo);

  const webDistExists = fs.existsSync(path.join(config.webDistDir, 'index.html'));
  if (webDistExists) {
    await fastify.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
    });

    fastify.setNotFoundHandler((request, reply) => {
      if (
        request.method === 'GET' &&
        !request.url.startsWith('/api/') &&
        !request.url.startsWith('/socket.io/')
      ) {
        return reply.sendFile('index.html');
      }
      return reply.status(404).send({ ok: false, error: 'Не найдено.' });
    });
  }

  fastify.addHook('onClose', async () => {
    manager.pauseAllRooms();
    manager.destroy();
    io.close();
    db.close();
  });

  return { fastify, io, db, repository, manager };
}

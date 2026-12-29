import { randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  chatHistorySchema,
  chatSendSchema,
  chatTypingSchema,
  reactionSendSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@watch-together/shared';
import type { RoomManager } from '../rooms/roomManager.js';
import { CHAT_RATE_LIMITS, type SocketRateLimiter } from '../security/socketRateLimit.js';
import type { ChatRepository } from './chatRepository.js';

type SocketData = {
  roomId?: string;
  clientId?: string;
};

export function registerChatHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>,
  manager: RoomManager,
  chatRepo: ChatRepository,
  rateLimiter: SocketRateLimiter,
): { clearTyping: () => void } {
  let isCurrentlyTyping = false;

  const clearTyping = () => {
    if (!isCurrentlyTyping) return;
    isCurrentlyTyping = false;
    const roomId = socket.data.roomId;
    const clientId = socket.data.clientId;
    if (!roomId || !clientId) return;
    const participant = manager.getParticipant(roomId, clientId);
    socket.to(roomId).emit('chat:typing', {
      clientId,
      name: participant?.name ?? 'Участник',
      avatar: participant?.avatar ?? '🎬',
      typing: false,
    });
  };

  socket.on('chat:send', (payload, ack) => {
    const roomId = socket.data.roomId;
    const clientId = socket.data.clientId;
    if (!roomId || !clientId) {
      ack?.({ ok: false, code: 'NOT_IN_ROOM', message: 'Сначала войдите в комнату.' });
      return;
    }

    const parsed = chatSendSchema.safeParse(payload);
    if (!parsed.success) {
      ack?.({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Некорректное сообщение.',
      });
      return;
    }

    const allowed = rateLimiter.consume(
      `${socket.id}:chat:send`,
      CHAT_RATE_LIMITS['chat:send'],
    );
    if (!allowed) {
      ack?.({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Слишком много сообщений. Подождите пару секунд.',
      });
      return;
    }

    if (parsed.data.kind === 'sticker' && parsed.data.stickerUrl.startsWith('/api/stickers/')) {
      const filename = parsed.data.stickerUrl.slice('/api/stickers/'.length);
      const record = chatRepo.findCustomStickerByFilename(filename);
      if (!record || record.roomId !== roomId) {
        ack?.({
          ok: false,
          code: 'INVALID_STICKER',
          message: 'Стикер не найден в этой комнате.',
        });
        return;
      }
    }

    const participant = manager.getParticipant(roomId, clientId);
    const saved = chatRepo.insertMessage({
      roomId,
      clientMsgId: parsed.data.clientMsgId,
      senderId: clientId,
      senderName: participant?.name ?? 'Зритель',
      senderAvatar: participant?.avatar ?? '🎬',
      kind: parsed.data.kind,
      body: parsed.data.kind === 'text' ? parsed.data.body : (parsed.data.body ?? ''),
      stickerUrl: parsed.data.kind === 'sticker' ? parsed.data.stickerUrl : null,
    });

    clearTyping();
    if (saved.inserted) {
      io.to(roomId).emit('chat:message', { message: saved.message });
    }
    ack?.({
      ok: true,
      status: 'delivered',
      message: saved.message,
    });
  });

  socket.on('chat:history', (payload, ack) => {
    if (typeof ack !== 'function') return;
    const roomId = socket.data.roomId;
    if (!roomId || !socket.data.clientId) {
      ack({ ok: false, code: 'NOT_IN_ROOM', message: 'Сначала войдите в комнату.' });
      return;
    }

    const parsed = chatHistorySchema.safeParse(payload ?? {});
    if (!parsed.success) {
      ack({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Некорректные параметры истории.',
      });
      return;
    }

    const history = chatRepo.getHistory(roomId, {
      beforeId: parsed.data.beforeId,
      limit: parsed.data.limit,
    });
    ack({
      ok: true,
      messages: history.messages,
      hasMore: history.hasMore,
    });
  });

  socket.on('chat:typing', (payload) => {
    const roomId = socket.data.roomId;
    const clientId = socket.data.clientId;
    if (!roomId || !clientId) return;

    const parsed = chatTypingSchema.safeParse(payload);
    if (!parsed.success) return;

    const allowed = rateLimiter.consume(
      `${socket.id}:chat:typing`,
      CHAT_RATE_LIMITS['chat:typing'],
    );
    if (!allowed) return;

    isCurrentlyTyping = parsed.data.typing;
    const participant = manager.getParticipant(roomId, clientId);
    socket.to(roomId).emit('chat:typing', {
      clientId,
      name: participant?.name ?? 'Зритель',
      avatar: participant?.avatar ?? '🎬',
      typing: parsed.data.typing,
    });
  });

  socket.on('reaction:send', (payload, ack) => {
    const roomId = socket.data.roomId;
    const clientId = socket.data.clientId;
    if (!roomId || !clientId) {
      ack?.({ ok: false, code: 'NOT_IN_ROOM', message: 'Сначала войдите в комнату.' });
      return;
    }

    const parsed = reactionSendSchema.safeParse(payload);
    if (!parsed.success) {
      ack?.({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message ?? 'Некорректная реакция.',
      });
      return;
    }

    const allowed = rateLimiter.consume(
      `${socket.id}:reaction:send`,
      CHAT_RATE_LIMITS['reaction:send'],
    );
    if (!allowed) {
      ack?.({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Слишком много реакций подряд.',
      });
      return;
    }

    const participant = manager.getParticipant(roomId, clientId);
    io.to(roomId).emit('reaction:burst', {
      id: randomUUID(),
      emoji: parsed.data.emoji,
      senderId: clientId,
      senderName: participant?.name ?? 'Зритель',
      senderAvatar: participant?.avatar ?? '🎬',
      createdAtMs: Date.now(),
    });
    ack?.({ ok: true });
  });

  return { clearTyping };
}

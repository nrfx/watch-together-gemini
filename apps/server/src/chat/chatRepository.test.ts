import { describe, expect, it } from 'vitest';
import { openSqliteDatabase } from '../db/sqlite.js';
import { runMigrations } from '../db/migrations.js';
import { RoomRepository } from '../rooms/roomRepository.js';
import { createInitialRoomState } from '../sync/syncEngine.js';
import { ChatRepository } from './chatRepository.js';

describe('ChatRepository', () => {
  function setup() {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const roomRepo = new RoomRepository(db);
    const room = roomRepo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });
    const chatRepo = new ChatRepository(db);
    return { db, room, chatRepo };
  }

  it('inserts text, sticker, and system messages and deduplicates by clientMsgId', () => {
    const { db, room, chatRepo } = setup();

    const first = chatRepo.insertMessage({
      roomId: room.id,
      clientMsgId: 'msg_aaaaaaaa',
      senderId: 'client-1',
      senderName: 'Алиса',
      senderAvatar: '🦊',
      kind: 'text',
      body: 'Привет!',
      createdAtMs: 1_000,
    });
    expect(first.inserted).toBe(true);

    const dup = chatRepo.insertMessage({
      roomId: room.id,
      clientMsgId: 'msg_aaaaaaaa',
      senderId: 'client-1',
      senderName: 'Алиса',
      senderAvatar: '🦊',
      kind: 'text',
      body: 'Привет!',
      createdAtMs: 1_500,
    });
    expect(dup.inserted).toBe(false);
    expect(dup.message.id).toBe(first.message.id);

    const sticker = chatRepo.insertMessage({
      roomId: room.id,
      clientMsgId: 'msg_bbbbbbbb',
      senderId: 'client-2',
      senderName: 'Боб',
      senderAvatar: '🐼',
      kind: 'sticker',
      body: 'Огонь',
      stickerUrl: '/stickers/1f525.webp',
      createdAtMs: 2_000,
    });
    expect(sticker.inserted).toBe(true);

    const sys = chatRepo.insertMessage({
      roomId: room.id,
      clientMsgId: null,
      senderId: null,
      senderName: 'Система',
      senderAvatar: '🎬',
      kind: 'system',
      body: 'Алиса поставил(а) паузу на 01:12',
      createdAtMs: 3_000,
    });
    expect(sys.inserted).toBe(true);

    const history = chatRepo.getHistory(room.id);
    expect(history.hasMore).toBe(false);
    expect(history.messages.map((m) => m.kind)).toEqual(['text', 'sticker', 'system']);

    db.close();
  });

  it('paginates message history chronologically with beforeId and hasMore', () => {
    const { db, room, chatRepo } = setup();

    for (let i = 1; i <= 5; i += 1) {
      chatRepo.insertMessage({
        roomId: room.id,
        clientMsgId: `msg_0000000${i}`,
        senderId: 'client-1',
        senderName: 'Алиса',
        senderAvatar: '🦊',
        kind: 'text',
        body: `Сообщение ${i}`,
        createdAtMs: i * 1_000,
      });
    }

    const page1 = chatRepo.getHistory(room.id, { limit: 2 });
    expect(page1.hasMore).toBe(true);
    expect(page1.messages.map((m) => m.body)).toEqual(['Сообщение 4', 'Сообщение 5']);

    const page2 = chatRepo.getHistory(room.id, {
      beforeId: page1.messages[0]!.id,
      limit: 2,
    });
    expect(page2.hasMore).toBe(true);
    expect(page2.messages.map((m) => m.body)).toEqual(['Сообщение 2', 'Сообщение 3']);

    const page3 = chatRepo.getHistory(room.id, {
      beforeId: page2.messages[0]!.id,
      limit: 2,
    });
    expect(page3.hasMore).toBe(false);
    expect(page3.messages.map((m) => m.body)).toEqual(['Сообщение 1']);

    db.close();
  });

  it('stores and retrieves custom sticker metadata per room', () => {
    const { db, room, chatRepo } = setup();

    const created = chatRepo.createCustomSticker({
      id: '123e4567-e89b-12d3-a456-426614174000',
      roomId: room.id,
      filename: '123e4567-e89b-12d3-a456-426614174000.png',
      mimeType: 'image/png',
      sizeBytes: 123,
      label: 'Кот',
      createdAtMs: 5_000,
    });
    expect(created.url).toBe('/api/stickers/123e4567-e89b-12d3-a456-426614174000.png');
    expect(chatRepo.listCustomStickers(room.id)).toEqual([created]);
    expect(
      chatRepo.findCustomStickerByFilename('123e4567-e89b-12d3-a456-426614174000.png'),
    ).toMatchObject({ roomId: room.id, mimeType: 'image/png' });

    db.close();
  });
});

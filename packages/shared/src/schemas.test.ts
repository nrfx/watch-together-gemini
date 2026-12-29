import { describe, expect, it } from 'vitest';
import { REACTION_EMOJIS } from './types.js';
import {
  chatHistorySchema,
  chatSendSchema,
  chatTypingSchema,
  createRoomSchema,
  reactionSendSchema,
  roomJoinSchema,
  syncCommandSchema,
  videoSourceSchema,
} from './schemas.js';

describe('Zod v4 shared schemas', () => {
  it('applies default maxParticipants = 2', () => {
    const parsed = createRoomSchema.parse({});
    expect(parsed.maxParticipants).toBe(2);
  });

  it('rejects roomId shorter than 16 characters with Russian error issue', () => {
    const result = roomJoinSchema.safeParse({
      roomId: 'short-id',
      clientId: 'client-123456',
      name: 'Анна',
      avatar: '🦊',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('16');
    }
  });

  it('accepts valid local and https video sources and rejects javascript:', () => {
    expect(
      videoSourceSchema.safeParse({
        kind: 'html5',
        url: '/test-video.mp4',
        originalInput: '/test-video.mp4',
      }).success,
    ).toBe(true);

    expect(
      videoSourceSchema.safeParse({
        kind: 'hls',
        url: 'https://example.com/stream.m3u8?token=abc',
        originalInput: 'https://example.com/stream.m3u8?token=abc',
      }).success,
    ).toBe(true);

    expect(
      videoSourceSchema.safeParse({
        kind: 'html5',
        url: 'javascript:alert(1)',
        originalInput: 'javascript:alert(1)',
      }).success,
    ).toBe(false);

    expect(
      videoSourceSchema.safeParse({
        kind: 'html5',
        url: '/../../etc/passwd.mp4',
        originalInput: '/../../etc/passwd.mp4',
      }).success,
    ).toBe(false);
  });

  it('validates discriminated syncCommand payloads', () => {
    expect(
      syncCommandSchema.safeParse({ type: 'play', baseSeq: 3, positionSec: 15 })
        .success,
    ).toBe(true);
    expect(
      syncCommandSchema.safeParse({ type: 'seek', baseSeq: 1 }).success,
    ).toBe(false);
    expect(
      syncCommandSchema.safeParse({ type: 'rate', baseSeq: 1, rate: 10 })
        .success,
    ).toBe(false);
  });

  it('validates chat text/sticker payloads and blocks external CDN or traversal sticker URLs', () => {
    expect(
      chatSendSchema.safeParse({
        kind: 'text',
        clientMsgId: 'msg_12345678',
        body: '  Привет!  ',
      }),
    ).toMatchObject({ success: true, data: { body: 'Привет!' } });

    expect(
      chatSendSchema.safeParse({
        kind: 'text',
        clientMsgId: 'msg_12345678',
        body: '   ',
      }).success,
    ).toBe(false);

    expect(
      chatSendSchema.safeParse({
        kind: 'text',
        clientMsgId: 'msg_12345678',
        body: 'a'.repeat(1_001),
      }).success,
    ).toBe(false);

    expect(
      chatSendSchema.safeParse({
        kind: 'sticker',
        clientMsgId: 'msg_12345678',
        stickerUrl: '/stickers/1f602.webp',
      }).success,
    ).toBe(true);

    expect(
      chatSendSchema.safeParse({
        kind: 'sticker',
        clientMsgId: 'msg_12345678',
        stickerUrl: '/api/stickers/123e4567-e89b-12d3-a456-426614174000.png',
      }).success,
    ).toBe(true);

    for (const badUrl of [
      'https://cdn.example.com/sticker.webp',
      'javascript:alert(1)',
      '/stickers/../secret.webp',
      '/api/stickers/not-a-uuid.png',
      '/api/stickers/123e4567-e89b-12d3-a456-426614174000.svg',
    ]) {
      expect(
        chatSendSchema.safeParse({
          kind: 'sticker',
          clientMsgId: 'msg_12345678',
          stickerUrl: badUrl,
        }).success,
        `expected rejection for ${badUrl}`,
      ).toBe(false);
    }
  });

  it('validates chatHistory, chatTyping, and reactionSend schemas', () => {
    expect(chatHistorySchema.parse({})).toEqual({ limit: 50 });
    expect(chatHistorySchema.safeParse({ beforeId: 0 }).success).toBe(false);
    expect(chatHistorySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(chatTypingSchema.safeParse({ typing: true }).success).toBe(true);

    for (const emoji of REACTION_EMOJIS) {
      expect(reactionSendSchema.safeParse({ emoji }).success).toBe(true);
    }
    expect(reactionSendSchema.safeParse({ emoji: '🎉' }).success).toBe(false);
  });
});

import { z } from 'zod';
import { REACTION_EMOJIS } from './types.js';

const SAFE_RELATIVE_MEDIA_PATH = /^\/[A-Za-z0-9._\-/]+\.(mp4|webm|m3u8)(\?[A-Za-z0-9=&._%-]*)?$/i;

export const SAFE_LOCAL_STICKER_PATH =
  /^\/(stickers\/[a-z0-9_]+\.webp|api\/stickers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|webp))$/i;

function isSafeHttpOrRelativeUrl(value: string): boolean {
  if (SAFE_RELATIVE_MEDIA_PATH.test(value) && !value.includes('..')) {
    return true;
  }
  const parsedUrl = z.url().safeParse(value);
  if (!parsedUrl.success) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeHttpUrl(value: string): boolean {
  const parsedUrl = z.url().safeParse(value);
  if (!parsedUrl.success) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const videoSourceKindSchema = z.enum([
  'html5',
  'hls',
  'youtube',
  'vk',
  'rutube',
  'external',
]);

export const videoSourceSchema = z.object({
  kind: videoSourceKindSchema,
  url: z
    .string()
    .min(1, { error: 'Укажите ссылку на видео' })
    .max(2048, { error: 'Ссылка слишком длинная' })
    .refine(isSafeHttpOrRelativeUrl, {
      error: 'Поддерживаются только http/https ссылки или локальный путь к видео',
    }),
  embedUrl: z
    .string()
    .max(2048)
    .refine(isSafeHttpUrl, { error: 'Некорректная embed-ссылка' })
    .optional(),
  videoId: z.string().min(1).max(128).optional(),
  ownerId: z.string().min(1).max(64).optional(),
  hash: z.string().min(1).max(128).optional(),
  startSec: z.number().finite().min(0).max(86400 * 7).optional(),
  title: z.string().max(256).optional(),
  originalInput: z.string().min(1).max(4096),
});

export const createRoomSchema = z.object({
  password: z
    .string()
    .max(128, { error: 'Пароль не должен превышать 128 символов' })
    .optional(),
  maxParticipants: z
    .number()
    .int({ error: 'Количество участников должно быть целым числом' })
    .min(2, { error: 'Минимум 2 участника' })
    .max(10, { error: 'Максимум 10 участников' })
    .default(2),
});

export const verifyPasswordSchema = z.object({
  password: z
    .string()
    .min(1, { error: 'Введите пароль' })
    .max(128, { error: 'Пароль слишком длинный' }),
});

export const roomIdParamSchema = z.object({
  roomId: z
    .string()
    .min(16, { error: 'Код комнаты должен содержать не менее 16 символов' })
    .max(64, { error: 'Некорректный код комнаты' })
    .regex(/^[A-Za-z0-9_-]+$/, { error: 'Некорректные символы в коде комнаты' }),
});

export const roomJoinSchema = z.object({
  roomId: roomIdParamSchema.shape.roomId,
  clientId: z
    .string()
    .min(8, { error: 'Некорректный идентификатор участника' })
    .max(64, { error: 'Некорректный идентификатор участника' })
    .regex(/^[A-Za-z0-9_-]+$/, { error: 'Некорректный идентификатор участника' }),
  name: z
    .string()
    .trim()
    .min(1, { error: 'Введите имя' })
    .max(32, { error: 'Имя не должно превышать 32 символа' }),
  avatar: z
    .string()
    .trim()
    .min(1, { error: 'Выберите аватар' })
    .max(16, { error: 'Слишком длинный аватар' }),
  password: z.string().max(128).optional(),
});

export const syncPingSchema = z.object({
  clientSentMs: z.number().finite().nonnegative(),
});

const positionSecSchema = z.number().finite().min(0).max(86400 * 7);
const baseSeqSchema = z.number().int().min(0);

export const syncCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('play'),
    baseSeq: baseSeqSchema,
    positionSec: positionSecSchema.optional(),
  }),
  z.object({
    type: z.literal('pause'),
    baseSeq: baseSeqSchema,
    positionSec: positionSecSchema.optional(),
  }),
  z.object({
    type: z.literal('seek'),
    baseSeq: baseSeqSchema,
    positionSec: positionSecSchema,
  }),
  z.object({
    type: z.literal('load'),
    baseSeq: baseSeqSchema,
    source: videoSourceSchema,
  }),
  z.object({
    type: z.literal('rate'),
    baseSeq: baseSeqSchema,
    rate: z.number().finite().min(0.25).max(4),
  }),
]);

export const syncBufferingSchema = z.object({
  buffering: z.boolean(),
});

export const syncAdSchema = z.object({
  inAd: z.boolean(),
});

export const syncHoldSchema = z.object({
  holding: z.boolean(),
});

export const participantWatchingSchema = z.object({
  watching: z.boolean(),
});

const clientMsgIdSchema = z
  .string()
  .min(8, { error: 'Некорректный идентификатор сообщения' })
  .max(64, { error: 'Некорректный идентификатор сообщения' })
  .regex(/^[A-Za-z0-9_-]+$/, { error: 'Некорректный идентификатор сообщения' });

export const chatSendSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    clientMsgId: clientMsgIdSchema,
    body: z
      .string()
      .trim()
      .min(1, { error: 'Сообщение не может быть пустым' })
      .max(1000, { error: 'Сообщение не должно превышать 1000 символов' }),
  }),
  z.object({
    kind: z.literal('sticker'),
    clientMsgId: clientMsgIdSchema,
    stickerUrl: z
      .string()
      .min(1, { error: 'Укажите стикер' })
      .max(256, { error: 'Некорректный путь к стикеру' })
      .refine((v) => SAFE_LOCAL_STICKER_PATH.test(v) && !v.includes('..'), {
        error: 'Разрешены только локальные стикеры приложения',
      }),
    body: z.string().trim().max(80).optional(),
  }),
]);

export const chatHistorySchema = z.object({
  beforeId: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

export const chatTypingSchema = z.object({
  typing: z.boolean(),
});

export const reactionSendSchema = z.object({
  emoji: z.enum(REACTION_EMOJIS, { error: 'Неподдерживаемая реакция' }),
});

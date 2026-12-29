import type Database from 'better-sqlite3';
import type { ChatMessage, ChatMessageKind, CustomSticker } from '@watch-together/shared';

type MessageRow = {
  id: number;
  room_id: string;
  client_msg_id: string | null;
  sender_id: string | null;
  sender_name: string;
  sender_avatar: string;
  kind: ChatMessageKind;
  body: string;
  sticker_url: string | null;
  created_at_ms: number;
};

type CustomStickerRow = {
  id: string;
  room_id: string;
  filename: string;
  mime_type: 'image/png' | 'image/webp';
  size_bytes: number;
  label: string;
  created_at_ms: number;
};

function rowToMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    roomId: row.room_id,
    clientMsgId: row.client_msg_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderAvatar: row.sender_avatar,
    kind: row.kind,
    body: row.body,
    stickerUrl: row.sticker_url,
    createdAtMs: row.created_at_ms,
  };
}

function rowToSticker(row: CustomStickerRow): CustomSticker {
  return {
    id: row.id,
    url: `/api/stickers/${row.filename}`,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    label: row.label,
    createdAtMs: row.created_at_ms,
  };
}

export class ChatRepository {
  readonly #insertMsgStmt: Database.Statement;
  readonly #findByClientMsgStmt: Database.Statement;
  readonly #historyLatestStmt: Database.Statement;
  readonly #historyBeforeStmt: Database.Statement;
  readonly #insertStickerStmt: Database.Statement;
  readonly #listStickersStmt: Database.Statement;
  readonly #findStickerByFilenameStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.#insertMsgStmt = this.db.prepare(`
      INSERT INTO messages (
        room_id, client_msg_id, sender_id, sender_name, sender_avatar, kind, body, sticker_url, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.#findByClientMsgStmt = this.db.prepare(`
      SELECT id, room_id, client_msg_id, sender_id, sender_name, sender_avatar, kind, body, sticker_url, created_at_ms
      FROM messages
      WHERE room_id = ? AND sender_id = ? AND client_msg_id = ?
    `);
    this.#historyLatestStmt = this.db.prepare(`
      SELECT id, room_id, client_msg_id, sender_id, sender_name, sender_avatar, kind, body, sticker_url, created_at_ms
      FROM messages
      WHERE room_id = ?
      ORDER BY id DESC
      LIMIT ?
    `);
    this.#historyBeforeStmt = this.db.prepare(`
      SELECT id, room_id, client_msg_id, sender_id, sender_name, sender_avatar, kind, body, sticker_url, created_at_ms
      FROM messages
      WHERE room_id = ? AND id < ?
      ORDER BY id DESC
      LIMIT ?
    `);
    this.#insertStickerStmt = this.db.prepare(`
      INSERT INTO custom_stickers (id, room_id, filename, mime_type, size_bytes, label, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    this.#listStickersStmt = this.db.prepare(`
      SELECT id, room_id, filename, mime_type, size_bytes, label, created_at_ms
      FROM custom_stickers
      WHERE room_id = ?
      ORDER BY created_at_ms DESC
      LIMIT ?
    `);
    this.#findStickerByFilenameStmt = this.db.prepare(`
      SELECT id, room_id, filename, mime_type, size_bytes, label, created_at_ms
      FROM custom_stickers
      WHERE filename = ?
    `);
  }

  insertMessage(params: {
    roomId: string;
    clientMsgId: string | null;
    senderId: string | null;
    senderName: string;
    senderAvatar: string;
    kind: ChatMessageKind;
    body: string;
    stickerUrl?: string | null;
    createdAtMs?: number;
  }): { message: ChatMessage; inserted: boolean } {
    const createdAtMs = params.createdAtMs ?? Date.now();
    const stickerUrl = params.stickerUrl ?? null;

    if (params.senderId && params.clientMsgId) {
      const existing = this.#findByClientMsgStmt.get(
        params.roomId,
        params.senderId,
        params.clientMsgId,
      ) as MessageRow | undefined;
      if (existing) {
        return { message: rowToMessage(existing), inserted: false };
      }
    }

    try {
      const info = this.#insertMsgStmt.run(
        params.roomId,
        params.clientMsgId,
        params.senderId,
        params.senderName,
        params.senderAvatar,
        params.kind,
        params.body,
        stickerUrl,
        createdAtMs,
      );
      return {
        inserted: true,
        message: {
          id: Number(info.lastInsertRowid),
          roomId: params.roomId,
          clientMsgId: params.clientMsgId,
          senderId: params.senderId,
          senderName: params.senderName,
          senderAvatar: params.senderAvatar,
          kind: params.kind,
          body: params.body,
          stickerUrl,
          createdAtMs,
        },
      };
    } catch (err) {
      if (params.senderId && params.clientMsgId) {
        const existing = this.#findByClientMsgStmt.get(
          params.roomId,
          params.senderId,
          params.clientMsgId,
        ) as MessageRow | undefined;
        if (existing) {
          return { message: rowToMessage(existing), inserted: false };
        }
      }
      throw err;
    }
  }

  getHistory(
    roomId: string,
    options: { beforeId?: number; limit?: number } = {},
  ): { messages: ChatMessage[]; hasMore: boolean } {
    const limit = Math.min(Math.max(1, options.limit ?? 50), 100);
    const rows = (
      options.beforeId !== undefined
        ? this.#historyBeforeStmt.all(roomId, options.beforeId, limit + 1)
        : this.#historyLatestStmt.all(roomId, limit + 1)
    ) as MessageRow[];

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    return {
      messages: sliced.reverse().map(rowToMessage),
      hasMore,
    };
  }

  createCustomSticker(params: {
    id: string;
    roomId: string;
    filename: string;
    mimeType: 'image/png' | 'image/webp';
    sizeBytes: number;
    label: string;
    createdAtMs?: number;
  }): CustomSticker {
    const createdAtMs = params.createdAtMs ?? Date.now();
    this.#insertStickerStmt.run(
      params.id,
      params.roomId,
      params.filename,
      params.mimeType,
      params.sizeBytes,
      params.label,
      createdAtMs,
    );
    return {
      id: params.id,
      url: `/api/stickers/${params.filename}`,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      label: params.label,
      createdAtMs,
    };
  }

  listCustomStickers(roomId: string, limit = 40): CustomSticker[] {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const rows = this.#listStickersStmt.all(roomId, safeLimit) as CustomStickerRow[];
    return rows.map(rowToSticker);
  }

  findCustomStickerByFilename(filename: string): {
    roomId: string;
    filename: string;
    mimeType: 'image/png' | 'image/webp';
    sticker: CustomSticker;
  } | null {
    const row = this.#findStickerByFilenameStmt.get(filename) as
      | CustomStickerRow
      | undefined;
    if (!row) return null;
    return {
      roomId: row.room_id,
      filename: row.filename,
      mimeType: row.mime_type,
      sticker: rowToSticker(row),
    };
  }
}

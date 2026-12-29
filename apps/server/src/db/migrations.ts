import type Database from 'better-sqlite3';

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      password_hash TEXT,
      max_participants INTEGER NOT NULL DEFAULT 2,
      state_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      client_msg_id TEXT,
      sender_id TEXT,
      sender_name TEXT NOT NULL,
      sender_avatar TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('text', 'sticker', 'system')),
      body TEXT NOT NULL,
      sticker_url TEXT,
      created_at_ms INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_room_id_id
      ON messages (room_id, id DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_room_client_msg
      ON messages (room_id, sender_id, client_msg_id)
      WHERE sender_id IS NOT NULL AND client_msg_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS custom_stickers (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      filename TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
      size_bytes INTEGER NOT NULL,
      label TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_custom_stickers_room_created
      ON custom_stickers (room_id, created_at_ms DESC);
  `);
}

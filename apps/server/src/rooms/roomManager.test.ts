import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { runMigrations } from '../db/migrations.js';
import { openSqliteDatabase } from '../db/sqlite.js';
import { createInitialRoomState } from '../sync/syncEngine.js';
import { RoomManager } from './roomManager.js';
import { RoomRepository } from './roomRepository.js';

const testSource = {
  kind: 'html5' as const,
  url: '/test-video.mp4',
  originalInput: '/test-video.mp4',
};

describe('RoomManager empty-room, shutdown, and DB-load pause guarantees', () => {
  it('pauses room and preserves current position when the last participant disconnects', () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const manager = new RoomManager(repo);
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-a',
      clientId: 'client-aaa1',
      name: 'Алиса',
      avatar: '🦊',
      nowMs: 1_000,
    });
    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-b',
      clientId: 'client-bbb2',
      name: 'Боб',
      avatar: '🐼',
      nowMs: 1_000,
    });

    manager.executeCommand(room.id, { type: 'load', baseSeq: 0, source: testSource }, 1_000);
    manager.executeCommand(room.id, { type: 'play', baseSeq: 1, positionSec: 10 }, 1_000);

    // B leaves at t=4_000: A is still in the room, so playback continues.
    const afterB = manager.leaveSocket(room.id, 'client-bbb2', 'sock-b', 4_000);
    expect(afterB.state?.playing).toBe(true);

    // A (last participant) leaves at t=7_000: room must pause at 16s (10 + 6).
    const afterA = manager.leaveSocket(room.id, 'client-aaa1', 'sock-a', 7_000);
    expect(afterA.stateChanged).toBe(true);
    expect(afterA.state?.playing).toBe(false);
    expect(afterA.state?.anchorPositionSec).toBeCloseTo(16, 5);
    expect(afterA.state?.anchorServerMs).toBe(7_000);
    expect(afterA.state?.waitingFor).toEqual([]);

    const persisted = repo.findById(room.id);
    expect(persisted?.state.playing).toBe(false);
    expect(persisted?.state.anchorPositionSec).toBeCloseTo(16, 5);
    expect(persisted?.state.waitingFor).toEqual([]);

    db.close();
  });

  it('preserves frozen waiting position when the last waiting participant disconnects', () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const manager = new RoomManager(repo);
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-a',
      clientId: 'client-aaa1',
      name: 'Алиса',
      avatar: '🦊',
      nowMs: 1_000,
    });

    manager.executeCommand(room.id, { type: 'load', baseSeq: 0, source: testSource }, 1_000);
    manager.executeCommand(room.id, { type: 'play', baseSeq: 1, positionSec: 5 }, 1_000);
    manager.setWaitingReason(room.id, 'client-aaa1', 'buffering', true, 4_000);

    // Waiting started at 4_000 (position frozen at 8s). Disconnecting at 20_000 must stay at 8s.
    const afterA = manager.leaveSocket(room.id, 'client-aaa1', 'sock-a', 20_000);
    expect(afterA.stateChanged).toBe(true);
    expect(afterA.state?.playing).toBe(false);
    expect(afterA.state?.anchorPositionSec).toBeCloseTo(8, 5);
    expect(afterA.state?.waitingFor).toEqual([]);

    db.close();
  });

  it('pauses all active rooms with current position on pauseAllRooms and on server close', async () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const manager = new RoomManager(repo);
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.executeCommand(room.id, { type: 'load', baseSeq: 0, source: testSource }, 1_000);
    manager.executeCommand(room.id, { type: 'play', baseSeq: 1, positionSec: 5 }, 1_000);

    manager.pauseAllRooms(6_000);

    const persisted = repo.findById(room.id);
    expect(persisted?.state.playing).toBe(false);
    expect(persisted?.state.anchorPositionSec).toBeCloseTo(10, 5);
    expect(persisted?.state.anchorServerMs).toBe(6_000);
    expect(persisted?.state.waitingFor).toEqual([]);
    db.close();

    // Full buildApp shutdown check with real SQLite file
    const tempDbPath = `/tmp/wt-shutdown-test-${Date.now()}.sqlite`;
    try {
      const app = await buildApp({
        host: '127.0.0.1',
        port: 0,
        sqlitePath: tempDbPath,
        corsOrigin: undefined,
        maxParticipantsDefault: 2,
        webDistDir: '/tmp/nonexistent-web-dist',
        trustProxy: false,
        stickersDir: `/tmp/wt-stickers-test-${Date.now()}`,
      });
      const r = app.repository.createRoom({
        maxParticipants: 2,
        passwordHash: null,
        initialState: createInitialRoomState(Date.now()),
      });
      app.manager.executeCommand(r.id, { type: 'load', baseSeq: 0, source: testSource });
      app.manager.executeCommand(r.id, { type: 'play', baseSeq: 1, positionSec: 12 });
      expect(app.manager.getState(r.id)?.playing).toBe(true);

      await app.fastify.close();

      const verifyDb = openSqliteDatabase(tempDbPath);
      const verifyRepo = new RoomRepository(verifyDb);
      const afterShutdown = verifyRepo.findById(r.id);
      expect(afterShutdown?.state.playing).toBe(false);
      expect(afterShutdown?.state.anchorPositionSec).toBeGreaterThanOrEqual(12);
      expect(afterShutdown?.state.waitingFor).toEqual([]);
      verifyDb.close();
    } finally {
      for (const suffix of ['', '-shm', '-wal']) {
        fs.rmSync(`${tempDbPath}${suffix}`, { force: true });
      }
    }
  });

  it('normalizes rooms loaded from SQLite so they are never in playing state', () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: {
        seq: 4,
        source: testSource,
        playing: true,
        anchorPositionSec: 25,
        anchorServerMs: 1_000,
        rate: 1,
        waitingFor: ['ghost-client'],
      },
      nowMs: 1_000,
    });

    const freshManager = new RoomManager(repo);
    const loadedState = freshManager.getState(room.id);
    expect(loadedState?.playing).toBe(false);
    expect(loadedState?.anchorPositionSec).toBe(25);
    expect(loadedState?.waitingFor).toEqual([]);

    const persisted = repo.findById(room.id);
    expect(persisted?.state.playing).toBe(false);
    expect(persisted?.state.waitingFor).toEqual([]);

    db.close();
  });
});

describe('RoomManager disconnected participant cleanup', () => {
  it('keeps disconnected participant during grace period, removes it afterwards, and broadcasts update', async () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const updates: Array<{ roomId: string; ids: string[] }> = [];
    const manager = new RoomManager(repo, {
      disconnectGraceMs: 40,
      onParticipantsChanged: (roomId, participants) => {
        updates.push({ roomId, ids: participants.map((p) => p.id) });
      },
    });
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-a',
      clientId: 'client-aaa1',
      name: 'Ноут',
      avatar: '🦊',
      nowMs: 1_000,
    });
    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-b',
      clientId: 'client-bbb2',
      name: 'Зритель',
      avatar: '🐱',
      nowMs: 1_500,
    });

    const left = manager.leaveSocket(room.id, 'client-bbb2', 'sock-b', 2_000);
    expect(left.participants.map((p) => [p.id, p.status])).toEqual([
      ['client-aaa1', 'in_room'],
      ['client-bbb2', 'disconnected'],
    ]);

    await new Promise((r) => setTimeout(r, 80));

    expect(manager.getParticipants(room.id).map((p) => p.id)).toEqual(['client-aaa1']);
    expect(updates.at(-1)).toEqual({ roomId: room.id, ids: ['client-aaa1'] });

    manager.destroy();
    db.close();
  });

  it('cancels grace removal when the same clientId reconnects before expiry', async () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const manager = new RoomManager(repo, { disconnectGraceMs: 40 });
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-b1',
      clientId: 'client-bbb2',
      name: 'Айфон',
      avatar: '🐼',
      nowMs: 1_000,
    });
    manager.leaveSocket(room.id, 'client-bbb2', 'sock-b1', 1_100);
    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-b2',
      clientId: 'client-bbb2',
      name: 'Айфон',
      avatar: '🐼',
      nowMs: 1_110,
    });

    await new Promise((r) => setTimeout(r, 80));

    expect(manager.getParticipants(room.id).map((p) => [p.id, p.connected])).toEqual([
      ['client-bbb2', true],
    ]);

    manager.destroy();
    db.close();
  });

  it('evicts stale disconnected ghosts immediately when a new participant fills maxParticipants', () => {
    const db = openSqliteDatabase(':memory:');
    runMigrations(db);
    const repo = new RoomRepository(db);
    const manager = new RoomManager(repo, { disconnectGraceMs: 60_000 });
    const room = repo.createRoom({
      maxParticipants: 2,
      passwordHash: null,
      initialState: createInitialRoomState(1_000),
      nowMs: 1_000,
    });

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-host',
      clientId: 'client-host1',
      name: 'Ноут',
      avatar: '🦊',
      nowMs: 1_000,
    });
    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-g1',
      clientId: 'client-ghost1',
      name: 'Зритель',
      avatar: '🐱',
      nowMs: 1_100,
    });
    manager.leaveSocket(room.id, 'client-ghost1', 'sock-g1', 1_200);

    manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-g2',
      clientId: 'client-ghost2',
      name: 'Зритель2',
      avatar: '🐻',
      nowMs: 1_300,
    });
    manager.leaveSocket(room.id, 'client-ghost2', 'sock-g2', 1_400);

    const joined3 = manager.joinRoom({
      roomId: room.id,
      socketId: 'sock-real',
      clientId: 'client-real3',
      name: 'Айфон',
      avatar: '🌙',
      nowMs: 1_500,
    });
    expect(joined3.ok).toBe(true);
    if (joined3.ok) {
      expect(joined3.participants.map((p) => [p.id, p.connected])).toEqual([
        ['client-host1', true],
        ['client-real3', true],
      ]);
    }

    manager.destroy();
    db.close();
  });
});

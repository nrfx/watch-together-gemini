import {
  computeTargetPosition,
  type Participant,
  type ParticipantStatus,
  type RoomMeta,
  type RoomState,
  type SyncCommand,
  type WaitingReasons,
} from '@watch-together/shared';
import type { RoomRepository } from './roomRepository.js';
import {
  applySyncCommand,
  continueWithoutWaiting,
  reconcileWaitingFor,
  type SyncCommandResult,
} from '../sync/syncEngine.js';

type ActiveParticipant = {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  socketIds: Set<string>;
  watching: boolean;
  waitingReasons: WaitingReasons;
  joinedAtMs: number;
  disconnectedAtMs: number | null;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
};

type ActiveRoom = {
  id: string;
  passwordHash: string | null;
  maxParticipants: number;
  state: RoomState;
  participants: Map<string, ActiveParticipant>;
};

export type RoomManagerOptions = {
  disconnectGraceMs?: number;
  onParticipantsChanged?: (roomId: string, participants: Participant[]) => void;
};

const DEFAULT_DISCONNECT_GRACE_MS = 30_000;

function computeStatus(p: ActiveParticipant): ParticipantStatus {
  if (!p.connected) return 'disconnected';
  if (p.waitingReasons.ad) return 'ad';
  if (p.waitingReasons.buffering) return 'buffering';
  if (p.watching) return 'watching';
  return 'in_room';
}

function toPublicParticipant(p: ActiveParticipant): Participant {
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    status: computeStatus(p),
    connected: p.connected,
    joinedAtMs: p.joinedAtMs,
    waitingReasons: { ...p.waitingReasons },
  };
}

function isWaiting(p: ActiveParticipant): boolean {
  return (
    p.connected &&
    (p.waitingReasons.buffering ||
      p.waitingReasons.ad ||
      p.waitingReasons.manual)
  );
}

export class RoomManager {
  readonly #rooms = new Map<string, ActiveRoom>();
  readonly #disconnectGraceMs: number;
  #onParticipantsChanged?: (roomId: string, participants: Participant[]) => void;

  constructor(
    private readonly repository: RoomRepository,
    options: RoomManagerOptions = {},
  ) {
    this.#disconnectGraceMs = options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
    this.#onParticipantsChanged = options.onParticipantsChanged;
  }

  setOnParticipantsChanged(
    cb: (roomId: string, participants: Participant[]) => void,
  ): void {
    this.#onParticipantsChanged = cb;
  }

  #clearDisconnectTimer(p: ActiveParticipant): void {
    if (p.disconnectTimer !== null) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
  }

  #pruneDisconnectedGhosts(room: ActiveRoom): void {
    if (this.#countConnected(room) >= room.maxParticipants) {
      for (const [id, p] of room.participants) {
        if (!p.connected) {
          this.#clearDisconnectTimer(p);
          room.participants.delete(id);
        }
      }
      return;
    }

    while (room.participants.size > room.maxParticipants) {
      let oldestId: string | null = null;
      let oldestTs = Infinity;
      for (const [id, p] of room.participants) {
        if (!p.connected) {
          const ts = p.disconnectedAtMs ?? p.joinedAtMs;
          if (ts < oldestTs) {
            oldestTs = ts;
            oldestId = id;
          }
        }
      }
      if (!oldestId) break;
      const victim = room.participants.get(oldestId);
      if (victim) {
        this.#clearDisconnectTimer(victim);
      }
      room.participants.delete(oldestId);
    }
  }

  #pauseRoomState(
    room: ActiveRoom,
    nowMs: number,
    advancePosition: boolean,
  ): boolean {
    if (!room.state.playing && room.state.waitingFor.length === 0) {
      return false;
    }

    const anchorPositionSec = advancePosition
      ? computeTargetPosition(room.state, nowMs)
      : Math.max(0, room.state.anchorPositionSec);

    room.state = {
      ...room.state,
      seq: room.state.seq + 1,
      playing: false,
      anchorPositionSec,
      anchorServerMs: nowMs,
      waitingFor: [],
    };
    this.repository.saveState(room.id, room.state, nowMs);
    return true;
  }

  #loadRoom(roomId: string): ActiveRoom | null {
    const cached = this.#rooms.get(roomId);
    if (cached) return cached;

    const stored = this.repository.findById(roomId);
    if (!stored) return null;

    const room: ActiveRoom = {
      id: stored.id,
      passwordHash: stored.passwordHash,
      maxParticipants: stored.maxParticipants,
      state: stored.state,
      participants: new Map(),
    };
    // Rooms loaded from SQLite must never resume in playing state after a restart.
    this.#pauseRoomState(room, Date.now(), false);
    this.#rooms.set(roomId, room);
    return room;
  }

  getRoomMeta(roomId: string): RoomMeta | null {
    const room = this.#loadRoom(roomId);
    if (!room) return null;
    return {
      roomId: room.id,
      hasPassword: room.passwordHash !== null,
      maxParticipants: room.maxParticipants,
      participantCount: this.#countConnected(room),
    };
  }

  getPasswordHash(roomId: string): { exists: boolean; passwordHash: string | null } {
    const room = this.#loadRoom(roomId);
    if (!room) return { exists: false, passwordHash: null };
    return { exists: true, passwordHash: room.passwordHash };
  }

  #countConnected(room: ActiveRoom): number {
    let count = 0;
    for (const p of room.participants.values()) {
      if (p.connected) count += 1;
    }
    return count;
  }

  #collectWaitingIds(room: ActiveRoom): string[] {
    const ids: string[] = [];
    for (const p of room.participants.values()) {
      if (isWaiting(p)) {
        ids.push(p.id);
      }
    }
    return ids;
  }

  #syncWaiting(room: ActiveRoom, nowMs: number): { changed: boolean; state: RoomState } {
    const result = reconcileWaitingFor(room.state, this.#collectWaitingIds(room), nowMs);
    if (result.changed) {
      room.state = result.state;
      this.repository.saveState(room.id, room.state, nowMs);
    }
    return result;
  }

  joinRoom(params: {
    roomId: string;
    socketId: string;
    clientId: string;
    name: string;
    avatar: string;
    nowMs?: number;
  }):
    | { ok: true; state: RoomState; participants: Participant[]; maxParticipants: number }
    | { ok: false; code: 'NOT_FOUND' | 'ROOM_FULL'; message: string } {
    const room = this.#loadRoom(params.roomId);
    if (!room) {
      return { ok: false, code: 'NOT_FOUND', message: 'Комната не найдена.' };
    }

    const existing = room.participants.get(params.clientId);
    const connectedCount = this.#countConnected(room);
    if ((!existing || !existing.connected) && connectedCount >= room.maxParticipants) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        message: `В комнате уже максимум участников (${room.maxParticipants}).`,
      };
    }

    const nowMs = params.nowMs ?? Date.now();
    if (existing) {
      this.#clearDisconnectTimer(existing);
      existing.name = params.name;
      existing.avatar = params.avatar;
      existing.connected = true;
      existing.disconnectedAtMs = null;
      existing.socketIds.add(params.socketId);
    } else {
      room.participants.set(params.clientId, {
        id: params.clientId,
        name: params.name,
        avatar: params.avatar,
        connected: true,
        socketIds: new Set([params.socketId]),
        watching: false,
        waitingReasons: { buffering: false, ad: false, manual: false },
        joinedAtMs: nowMs,
        disconnectedAtMs: null,
        disconnectTimer: null,
      });
    }

    this.#pruneDisconnectedGhosts(room);

    return {
      ok: true,
      state: room.state,
      participants: this.getParticipants(params.roomId),
      maxParticipants: room.maxParticipants,
    };
  }

  leaveSocket(
    roomId: string,
    clientId: string,
    socketId: string,
    nowMs: number = Date.now(),
  ): {
    participants: Participant[];
    stateChanged: boolean;
    state: RoomState | null;
  } {
    const room = this.#rooms.get(roomId);
    if (!room) {
      return { participants: [], stateChanged: false, state: null };
    }

    const participant = room.participants.get(clientId);
    if (!participant) {
      return {
        participants: this.getParticipants(roomId),
        stateChanged: false,
        state: room.state,
      };
    }

    participant.socketIds.delete(socketId);
    let stateChanged = false;
    if (participant.socketIds.size === 0) {
      participant.connected = false;
      participant.disconnectedAtMs = nowMs;
      participant.watching = false;
      participant.waitingReasons = { buffering: false, ad: false, manual: false };
      this.#clearDisconnectTimer(participant);
      participant.disconnectTimer = setTimeout(() => {
        const activeRoom = this.#rooms.get(roomId);
        if (!activeRoom) return;
        const current = activeRoom.participants.get(clientId);
        if (!current || current.connected || current.socketIds.size > 0) return;
        current.disconnectTimer = null;
        activeRoom.participants.delete(clientId);
        this.#onParticipantsChanged?.(roomId, this.getParticipants(roomId));
      }, this.#disconnectGraceMs);

      if (this.#countConnected(room) === 0) {
        // Freeze current position (respecting any active waitingFor) before clearing flags.
        stateChanged = this.#pauseRoomState(room, nowMs, true);
      } else {
        const waitingResult = this.#syncWaiting(room, nowMs);
        stateChanged = waitingResult.changed;
      }
    }

    return {
      participants: this.getParticipants(roomId),
      stateChanged,
      state: room.state,
    };
  }

  pauseAllRooms(nowMs: number = Date.now()): void {
    for (const room of this.#rooms.values()) {
      for (const p of room.participants.values()) {
        this.#clearDisconnectTimer(p);
        p.waitingReasons = { buffering: false, ad: false, manual: false };
      }
      this.#pauseRoomState(room, nowMs, true);
    }
  }

  destroy(): void {
    for (const room of this.#rooms.values()) {
      for (const p of room.participants.values()) {
        this.#clearDisconnectTimer(p);
      }
    }
  }

  getParticipant(roomId: string, clientId: string): Participant | null {
    const room = this.#rooms.get(roomId);
    if (!room) return null;
    const p = room.participants.get(clientId);
    return p ? toPublicParticipant(p) : null;
  }

  getParticipants(roomId: string): Participant[] {
    const room = this.#rooms.get(roomId);
    if (!room) return [];
    return Array.from(room.participants.values())
      .sort((a, b) => a.joinedAtMs - b.joinedAtMs)
      .map(toPublicParticipant);
  }

  getState(roomId: string): RoomState | null {
    const room = this.#loadRoom(roomId);
    return room ? room.state : null;
  }

  executeCommand(
    roomId: string,
    command: SyncCommand,
    nowMs: number = Date.now(),
  ): SyncCommandResult {
    const room = this.#loadRoom(roomId);
    if (!room) {
      return {
        ok: false,
        code: 'NO_SOURCE',
        message: 'Комната не найдена.',
      };
    }

    const result = applySyncCommand(room.state, command, nowMs);
    if (result.ok) {
      room.state = result.state;
      // Loading a new video resets waiting flags across participants.
      if (command.type === 'load') {
        for (const p of room.participants.values()) {
          p.waitingReasons = { buffering: false, ad: false, manual: false };
        }
      }
      this.repository.saveState(room.id, room.state, nowMs);
    }
    return result;
  }

  setWaitingReason(
    roomId: string,
    clientId: string,
    reason: keyof WaitingReasons,
    active: boolean,
    nowMs: number = Date.now(),
  ): {
    stateChanged: boolean;
    state: RoomState | null;
    participants: Participant[];
  } {
    const room = this.#rooms.get(roomId);
    if (!room) {
      return { stateChanged: false, state: null, participants: [] };
    }
    const participant = room.participants.get(clientId);
    if (!participant || !participant.connected) {
      return {
        stateChanged: false,
        state: room.state,
        participants: this.getParticipants(roomId),
      };
    }
    participant.waitingReasons[reason] = active;
    const waitingResult = this.#syncWaiting(room, nowMs);
    return {
      stateChanged: waitingResult.changed,
      state: room.state,
      participants: this.getParticipants(roomId),
    };
  }

  clearAllWaiting(
    roomId: string,
    nowMs: number = Date.now(),
  ): {
    stateChanged: boolean;
    state: RoomState | null;
    participants: Participant[];
  } {
    const room = this.#rooms.get(roomId);
    if (!room) {
      return { stateChanged: false, state: null, participants: [] };
    }
    for (const p of room.participants.values()) {
      p.waitingReasons = { buffering: false, ad: false, manual: false };
    }
    const result = continueWithoutWaiting(room.state, nowMs);
    if (result.changed) {
      room.state = result.state;
      this.repository.saveState(room.id, room.state, nowMs);
    }
    return {
      stateChanged: result.changed,
      state: room.state,
      participants: this.getParticipants(roomId),
    };
  }

  setWatching(
    roomId: string,
    clientId: string,
    watching: boolean,
  ): Participant[] {
    const room = this.#rooms.get(roomId);
    if (!room) return [];
    const participant = room.participants.get(clientId);
    if (participant && participant.connected) {
      participant.watching = watching;
    }
    return this.getParticipants(roomId);
  }
}

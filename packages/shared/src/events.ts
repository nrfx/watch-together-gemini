import type {
  ChatMessage,
  Participant,
  ReactionBurst,
  ReactionEmoji,
  RoomSnapshot,
  RoomState,
  SyncCommand,
} from './types.js';

export type SyncPingPayload = {
  clientSentMs: number;
};

export type SyncPongResponse = {
  clientSentMs: number;
  serverMs: number;
};

export type RoomJoinPayload = {
  roomId: string;
  clientId: string;
  name: string;
  avatar: string;
  password?: string;
};

export type RoomJoinAck =
  | { ok: true; snapshot: RoomSnapshot }
  | {
      ok: false;
      code:
        | 'VALIDATION_ERROR'
        | 'NOT_FOUND'
        | 'WRONG_PASSWORD'
        | 'ROOM_FULL';
      message: string;
    };

export type SyncCommandAck =
  | { ok: true; state: RoomState; serverNowMs: number }
  | {
      ok: false;
      code: 'VALIDATION_ERROR' | 'NOT_IN_ROOM' | 'STALE_SEQ' | 'NO_SOURCE';
      message: string;
      state?: RoomState;
      serverNowMs?: number;
    };

export type RoomStateEventPayload = {
  state: RoomState;
  serverNowMs: number;
  actorId?: string;
  reason?: string;
};

export type ChatSendPayload =
  | {
      kind: 'text';
      clientMsgId: string;
      body: string;
    }
  | {
      kind: 'sticker';
      clientMsgId: string;
      stickerUrl: string;
      body?: string;
    };

export type ChatSendAck =
  | {
      ok: true;
      status: 'delivered';
      message: ChatMessage;
    }
  | {
      ok: false;
      code: 'VALIDATION_ERROR' | 'NOT_IN_ROOM' | 'RATE_LIMITED' | 'INVALID_STICKER';
      message: string;
    };

export type ChatHistoryPayload = {
  beforeId?: number;
  limit?: number;
};

export type ChatHistoryAck =
  | {
      ok: true;
      messages: ChatMessage[];
      hasMore: boolean;
    }
  | {
      ok: false;
      code: 'VALIDATION_ERROR' | 'NOT_IN_ROOM';
      message: string;
    };

export type ChatTypingPayload = {
  typing: boolean;
};

export type ChatTypingEvent = {
  clientId: string;
  name: string;
  avatar: string;
  typing: boolean;
};

export type ReactionSendPayload = {
  emoji: ReactionEmoji;
};

export type ReactionSendAck =
  | { ok: true }
  | { ok: false; code: 'VALIDATION_ERROR' | 'NOT_IN_ROOM' | 'RATE_LIMITED'; message: string };

export type ClientToServerEvents = {
  'sync:ping': (
    payload: SyncPingPayload,
    ack: (res: SyncPongResponse) => void,
  ) => void;
  'room:join': (
    payload: RoomJoinPayload,
    ack: (res: RoomJoinAck) => void,
  ) => void;
  'sync:command': (
    payload: SyncCommand,
    ack?: (res: SyncCommandAck) => void,
  ) => void;
  'sync:buffering': (payload: { buffering: boolean }) => void;
  'sync:ad': (payload: { inAd: boolean }) => void;
  'sync:hold': (payload: { holding: boolean }) => void;
  'sync:continueWithoutWaiting': () => void;
  'sync:requestState': () => void;
  'participant:watching': (payload: { watching: boolean }) => void;
  'chat:send': (
    payload: ChatSendPayload,
    ack?: (res: ChatSendAck) => void,
  ) => void;
  'chat:history': (
    payload: ChatHistoryPayload,
    ack: (res: ChatHistoryAck) => void,
  ) => void;
  'chat:typing': (payload: ChatTypingPayload) => void;
  'reaction:send': (
    payload: ReactionSendPayload,
    ack?: (res: ReactionSendAck) => void,
  ) => void;
};

export type ServerToClientEvents = {
  'room:state': (payload: RoomStateEventPayload) => void;
  'room:participants': (payload: { participants: Participant[] }) => void;
  'room:error': (payload: { code: string; message: string }) => void;
  'chat:message': (payload: { message: ChatMessage }) => void;
  'chat:typing': (payload: ChatTypingEvent) => void;
  'reaction:burst': (payload: ReactionBurst) => void;
};

import type {
  ChatHistoryAck,
  ChatHistoryPayload,
  ChatMessage,
  ChatMessageKind,
  ChatSendAck,
  ChatSendPayload,
  ChatTypingEvent,
  ReactionBurst,
  ReactionEmoji,
  ReactionSendAck,
} from '@watch-together/shared';

export type DeliveryStatus = 'sending' | 'delivered' | 'failed';

export type ChatMessageItem = {
  key: string;
  id: number | null;
  clientMsgId: string | null;
  senderId: string | null;
  senderName: string;
  senderAvatar: string;
  kind: ChatMessageKind;
  body: string;
  stickerUrl: string | null;
  createdAtMs: number;
  status: DeliveryStatus;
  errorText?: string;
};

export type ActiveReaction = ReactionBurst & {
  xPct: number;
  driftX: number;
};

export type TypingUser = {
  clientId: string;
  name: string;
  avatar: string;
};

export type ChatSnapshot = {
  messages: ChatMessageItem[];
  hasMore: boolean;
  loadingHistory: boolean;
  typingUsers: TypingUser[];
  reactions: ActiveReaction[];
  unreadCount: number;
};

export type ChatTransport = {
  sendChat: (payload: ChatSendPayload, ack: (res: ChatSendAck) => void) => void;
  fetchHistory: (payload: ChatHistoryPayload, ack: (res: ChatHistoryAck) => void) => void;
  sendTyping: (typing: boolean) => void;
  sendReaction: (emoji: ReactionEmoji, ack?: (res: ReactionSendAck) => void) => void;
};

export type ChatManagerOptions = {
  selfId: string;
  selfName: string;
  selfAvatar: string;
  transport: ChatTransport;
  onChange: (snapshot: ChatSnapshot) => void;
  now?: () => number;
  generateId?: () => string;
  typingThrottleMs?: number;
  typingAutoStopMs?: number;
  remoteTypingExpiryMs?: number;
  reactionDurationMs?: number;
  maxReactions?: number;
  ackTimeoutMs?: number;
};

function defaultGenerateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function fromServerMessage(msg: ChatMessage): ChatMessageItem {
  return {
    key: `srv_${msg.id}`,
    id: msg.id,
    clientMsgId: msg.clientMsgId,
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderAvatar: msg.senderAvatar,
    kind: msg.kind,
    body: msg.body,
    stickerUrl: msg.stickerUrl,
    createdAtMs: msg.createdAtMs,
    status: 'delivered',
  };
}

function computeReactionLane(id: string): { xPct: number; driftX: number } {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return {
    xPct: 12 + (hash % 76),
    driftX: ((hash >> 8) % 36) - 18,
  };
}

export class ChatManager {
  readonly #selfId: string;
  readonly #selfName: string;
  readonly #selfAvatar: string;
  readonly #transport: ChatTransport;
  readonly #onChange: (snapshot: ChatSnapshot) => void;
  readonly #now: () => number;
  readonly #generateId: () => string;
  readonly #typingThrottleMs: number;
  readonly #typingAutoStopMs: number;
  readonly #remoteTypingExpiryMs: number;
  readonly #reactionDurationMs: number;
  readonly #maxReactions: number;
  readonly #ackTimeoutMs: number;

  #messages: ChatMessageItem[] = [];
  #hasMore = false;
  #loadingHistory = false;
  #unreadCount = 0;
  #isPanelOpen = true;
  #destroyed = false;

  #localTypingActive = false;
  #lastTypingSentMs = 0;
  #localTypingStopTimer: ReturnType<typeof setTimeout> | null = null;
  #remoteTyping = new Map<string, { user: TypingUser; timer: ReturnType<typeof setTimeout> }>();

  #reactions: ActiveReaction[] = [];
  #reactionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #pendingAckTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: ChatManagerOptions) {
    this.#selfId = options.selfId;
    this.#selfName = options.selfName;
    this.#selfAvatar = options.selfAvatar;
    this.#transport = options.transport;
    this.#onChange = options.onChange;
    this.#now = options.now ?? (() => Date.now());
    this.#generateId = options.generateId ?? defaultGenerateId;
    this.#typingThrottleMs = options.typingThrottleMs ?? 2_000;
    this.#typingAutoStopMs = options.typingAutoStopMs ?? 3_000;
    this.#remoteTypingExpiryMs = options.remoteTypingExpiryMs ?? 5_000;
    this.#reactionDurationMs = options.reactionDurationMs ?? 2_400;
    this.#maxReactions = options.maxReactions ?? 16;
    this.#ackTimeoutMs = options.ackTimeoutMs ?? 8_000;
  }

  getSnapshot(): ChatSnapshot {
    return {
      messages: [...this.#messages],
      hasMore: this.#hasMore,
      loadingHistory: this.#loadingHistory,
      typingUsers: Array.from(this.#remoteTyping.values(), (entry) => entry.user),
      reactions: [...this.#reactions],
      unreadCount: this.#unreadCount,
    };
  }

  #emit(): void {
    if (this.#destroyed) return;
    this.#onChange(this.getSnapshot());
  }

  #sortMessages(): void {
    this.#messages.sort((a, b) => {
      if (a.id !== null && b.id !== null) return a.id - b.id;
      if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
      return a.key.localeCompare(b.key);
    });
  }

  #clearAckTimer(clientMsgId: string): void {
    const timer = this.#pendingAckTimers.get(clientMsgId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#pendingAckTimers.delete(clientMsgId);
    }
  }

  #upsertServerMessage(msg: ChatMessage): boolean {
    const byIdIdx = this.#messages.findIndex((item) => item.id === msg.id);
    if (byIdIdx !== -1) {
      this.#messages[byIdIdx] = fromServerMessage(msg);
      return false;
    }

    if (msg.clientMsgId && msg.senderId) {
      const byClientIdx = this.#messages.findIndex(
        (item) => item.clientMsgId === msg.clientMsgId && item.senderId === msg.senderId,
      );
      if (byClientIdx !== -1) {
        this.#clearAckTimer(msg.clientMsgId);
        this.#messages[byClientIdx] = fromServerMessage(msg);
        this.#sortMessages();
        return false;
      }
    }

    this.#messages.push(fromServerMessage(msg));
    this.#sortMessages();
    return true;
  }

  setPanelOpen(open: boolean): void {
    this.#isPanelOpen = open;
    if (open && this.#unreadCount > 0) {
      this.#unreadCount = 0;
      this.#emit();
    }
  }

  loadInitialHistory(limit = 50): void {
    if (this.#destroyed || this.#loadingHistory) return;
    this.#loadingHistory = true;
    this.#emit();

    this.#transport.fetchHistory({ limit }, (res) => {
      if (this.#destroyed) return;
      this.#loadingHistory = false;
      if (res.ok) {
        for (const msg of res.messages) {
          this.#upsertServerMessage(msg);
        }
        this.#hasMore = res.hasMore;
      }
      this.#emit();
    });
  }

  loadOlderHistory(limit = 50): void {
    if (this.#destroyed || this.#loadingHistory || !this.#hasMore) return;
    const oldest = this.#messages.find((m) => m.id !== null);
    if (!oldest || oldest.id === null) return;

    this.#loadingHistory = true;
    this.#emit();

    this.#transport.fetchHistory({ beforeId: oldest.id, limit }, (res) => {
      if (this.#destroyed) return;
      this.#loadingHistory = false;
      if (res.ok) {
        for (const msg of res.messages) {
          this.#upsertServerMessage(msg);
        }
        this.#hasMore = res.hasMore;
      }
      this.#emit();
    });
  }

  sendText(rawText: string): boolean {
    const body = rawText.trim();
    if (!body || body.length > 1000 || this.#destroyed) return false;
    this.stopTyping();

    const clientMsgId = this.#generateId();
    const item: ChatMessageItem = {
      key: `local_${clientMsgId}`,
      id: null,
      clientMsgId,
      senderId: this.#selfId,
      senderName: this.#selfName,
      senderAvatar: this.#selfAvatar,
      kind: 'text',
      body,
      stickerUrl: null,
      createdAtMs: this.#now(),
      status: 'sending',
    };
    this.#messages.push(item);
    this.#emit();

    this.#dispatchChatSend({ kind: 'text', clientMsgId, body });
    return true;
  }

  sendSticker(stickerUrl: string, label?: string): boolean {
    if (!stickerUrl || this.#destroyed) return false;
    const clientMsgId = this.#generateId();
    const body = label?.trim().slice(0, 80) ?? '';
    const item: ChatMessageItem = {
      key: `local_${clientMsgId}`,
      id: null,
      clientMsgId,
      senderId: this.#selfId,
      senderName: this.#selfName,
      senderAvatar: this.#selfAvatar,
      kind: 'sticker',
      body,
      stickerUrl,
      createdAtMs: this.#now(),
      status: 'sending',
    };
    this.#messages.push(item);
    this.#emit();

    this.#dispatchChatSend({
      kind: 'sticker',
      clientMsgId,
      stickerUrl,
      body: body || undefined,
    });
    return true;
  }

  retryMessage(clientMsgId: string): boolean {
    if (this.#destroyed) return false;
    const idx = this.#messages.findIndex(
      (item) => item.clientMsgId === clientMsgId && item.senderId === this.#selfId,
    );
    if (idx === -1) return false;
    const item = this.#messages[idx];
    if (item.status !== 'failed') return false;

    this.#messages[idx] = { ...item, status: 'sending', errorText: undefined };
    this.#emit();

    if (item.kind === 'sticker' && item.stickerUrl) {
      this.#dispatchChatSend({
        kind: 'sticker',
        clientMsgId,
        stickerUrl: item.stickerUrl,
        body: item.body || undefined,
      });
    } else {
      this.#dispatchChatSend({
        kind: 'text',
        clientMsgId,
        body: item.body,
      });
    }
    return true;
  }

  #dispatchChatSend(payload: ChatSendPayload): void {
    const clientMsgId = payload.clientMsgId;
    this.#clearAckTimer(clientMsgId);

    const timeout = setTimeout(() => {
      this.#pendingAckTimers.delete(clientMsgId);
      const idx = this.#messages.findIndex(
        (item) =>
          item.clientMsgId === clientMsgId &&
          item.senderId === this.#selfId &&
          item.status === 'sending',
      );
      if (idx === -1) return;
      this.#messages[idx] = {
        ...this.#messages[idx],
        status: 'failed',
        errorText: 'Нет ответа от сервера.',
      };
      this.#emit();
    }, this.#ackTimeoutMs);
    this.#pendingAckTimers.set(clientMsgId, timeout);

    this.#transport.sendChat(payload, (res) => {
      if (this.#destroyed) return;
      this.#clearAckTimer(clientMsgId);
      if (res.ok) {
        this.#upsertServerMessage(res.message);
      } else {
        const idx = this.#messages.findIndex(
          (item) => item.clientMsgId === clientMsgId && item.senderId === this.#selfId,
        );
        if (idx !== -1 && this.#messages[idx].status !== 'delivered') {
          this.#messages[idx] = {
            ...this.#messages[idx],
            status: 'failed',
            errorText: res.message,
          };
        }
      }
      this.#emit();
    });
  }

  handleIncomingMessage(msg: ChatMessage): void {
    if (this.#destroyed) return;
    const isNew = this.#upsertServerMessage(msg);
    if (
      isNew &&
      !this.#isPanelOpen &&
      msg.kind !== 'system' &&
      msg.senderId !== this.#selfId
    ) {
      this.#unreadCount += 1;
    }
    this.#emit();
  }

  notifyInputChanged(value: string): void {
    if (this.#destroyed) return;
    if (!value.trim()) {
      this.stopTyping();
      return;
    }

    const now = this.#now();
    if (!this.#localTypingActive || now - this.#lastTypingSentMs >= this.#typingThrottleMs) {
      this.#localTypingActive = true;
      this.#lastTypingSentMs = now;
      this.#transport.sendTyping(true);
    }

    if (this.#localTypingStopTimer !== null) {
      clearTimeout(this.#localTypingStopTimer);
    }
    this.#localTypingStopTimer = setTimeout(() => {
      this.stopTyping();
    }, this.#typingAutoStopMs);
  }

  stopTyping(): void {
    if (this.#localTypingStopTimer !== null) {
      clearTimeout(this.#localTypingStopTimer);
      this.#localTypingStopTimer = null;
    }
    if (!this.#localTypingActive) return;
    this.#localTypingActive = false;
    if (!this.#destroyed) {
      this.#transport.sendTyping(false);
    }
  }

  handleTypingEvent(event: ChatTypingEvent): void {
    if (this.#destroyed || event.clientId === this.#selfId) return;
    const existing = this.#remoteTyping.get(event.clientId);
    if (existing) {
      clearTimeout(existing.timer);
      this.#remoteTyping.delete(event.clientId);
    }

    if (event.typing) {
      const timer = setTimeout(() => {
        this.#remoteTyping.delete(event.clientId);
        this.#emit();
      }, this.#remoteTypingExpiryMs);
      this.#remoteTyping.set(event.clientId, {
        user: {
          clientId: event.clientId,
          name: event.name,
          avatar: event.avatar,
        },
        timer,
      });
    }
    this.#emit();
  }

  sendReaction(emoji: ReactionEmoji): void {
    if (this.#destroyed) return;
    this.#transport.sendReaction(emoji);
  }

  handleReactionBurst(burst: ReactionBurst): void {
    if (this.#destroyed) return;
    if (this.#reactions.some((r) => r.id === burst.id)) return;

    const lane = computeReactionLane(burst.id);
    this.#reactions.push({ ...burst, ...lane });
    while (this.#reactions.length > this.#maxReactions) {
      const dropped = this.#reactions.shift();
      if (dropped) {
        const timer = this.#reactionTimers.get(dropped.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.#reactionTimers.delete(dropped.id);
        }
      }
    }

    const timer = setTimeout(() => {
      this.#reactionTimers.delete(burst.id);
      this.#reactions = this.#reactions.filter((r) => r.id !== burst.id);
      this.#emit();
    }, this.#reactionDurationMs);
    this.#reactionTimers.set(burst.id, timer);
    this.#emit();
  }

  destroy(): void {
    this.#destroyed = true;
    if (this.#localTypingStopTimer !== null) {
      clearTimeout(this.#localTypingStopTimer);
      this.#localTypingStopTimer = null;
    }
    for (const entry of this.#remoteTyping.values()) {
      clearTimeout(entry.timer);
    }
    this.#remoteTyping.clear();
    for (const timer of this.#reactionTimers.values()) {
      clearTimeout(timer);
    }
    this.#reactionTimers.clear();
    for (const timer of this.#pendingAckTimers.values()) {
      clearTimeout(timer);
    }
    this.#pendingAckTimers.clear();
  }
}

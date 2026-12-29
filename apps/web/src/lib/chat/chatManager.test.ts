import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { ChatHistoryAck, ChatSendAck, ChatSendPayload } from '@watch-together/shared';
import { ChatManager, type ChatSnapshot, type ChatTransport } from './chatManager';

describe('ChatManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    let lastSnapshot: ChatSnapshot | null = null;
    let idSeq = 0;
    const sendCalls: Array<{ payload: ChatSendPayload; ack: (res: ChatSendAck) => void }> = [];
    const historyCalls: Array<{
      beforeId?: number;
      limit?: number;
      ack: (res: ChatHistoryAck) => void;
    }> = [];
    const typingCalls: boolean[] = [];
    const reactionCalls: string[] = [];

    const transport: ChatTransport = {
      sendChat: (payload, ack) => {
        sendCalls.push({ payload, ack });
      },
      fetchHistory: (payload, ack) => {
        historyCalls.push({ ...payload, ack });
      },
      sendTyping: (typing) => {
        typingCalls.push(typing);
      },
      sendReaction: (emoji) => {
        reactionCalls.push(emoji);
      },
    };

    const manager = new ChatManager({
      selfId: 'alice-id-1',
      selfName: 'Алиса',
      selfAvatar: '🦊',
      transport,
      onChange: (snap) => {
        lastSnapshot = snap;
      },
      generateId: () => `client-msg-${++idSeq}`,
    });

    return {
      manager,
      getSnap: () => lastSnapshot ?? manager.getSnapshot(),
      sendCalls,
      historyCalls,
      typingCalls,
      reactionCalls,
    };
  }

  it('deduplicates broadcast arriving before ack and marks message delivered', () => {
    const { manager, getSnap, sendCalls } = setup();
    expect(manager.sendText('Привет!')).toBe(true);
    expect(getSnap().messages).toHaveLength(1);
    expect(getSnap().messages[0].status).toBe('sending');

    const sent = sendCalls[0];
    const serverMsg = {
      id: 42,
      roomId: 'room-1',
      clientMsgId: sent.payload.clientMsgId,
      senderId: 'alice-id-1',
      senderName: 'Алиса',
      senderAvatar: '🦊',
      kind: 'text' as const,
      body: 'Привет!',
      stickerUrl: null,
      createdAtMs: Date.now(),
    };

    manager.handleIncomingMessage(serverMsg);
    expect(getSnap().messages).toHaveLength(1);
    expect(getSnap().messages[0].status).toBe('delivered');
    expect(getSnap().messages[0].id).toBe(42);

    sent.ack({ ok: true, status: 'delivered', message: serverMsg });
    expect(getSnap().messages).toHaveLength(1);
    expect(getSnap().messages[0].status).toBe('delivered');
  });

  it('marks failed message on error ack or timeout and allows retry', () => {
    const { manager, getSnap, sendCalls } = setup();
    manager.sendText('Проверка');
    sendCalls[0].ack({ ok: false, code: 'RATE_LIMITED', message: 'Слишком часто.' });
    expect(getSnap().messages[0].status).toBe('failed');
    expect(getSnap().messages[0].errorText).toBe('Слишком часто.');

    expect(manager.retryMessage('client-msg-1')).toBe(true);
    expect(sendCalls).toHaveLength(2);
    expect(getSnap().messages[0].status).toBe('sending');

    vi.advanceTimersByTime(8_000);
    expect(getSnap().messages[0].status).toBe('failed');
  });

  it('loads initial and older history without duplicates', () => {
    const { manager, getSnap, historyCalls } = setup();
    manager.loadInitialHistory(2);
    historyCalls[0].ack({
      ok: true,
      hasMore: true,
      messages: [
        {
          id: 2,
          roomId: 'r',
          clientMsgId: null,
          senderId: 'bob',
          senderName: 'Боб',
          senderAvatar: '🐻',
          kind: 'text',
          body: 'Второе',
          stickerUrl: null,
          createdAtMs: 200,
        },
        {
          id: 3,
          roomId: 'r',
          clientMsgId: null,
          senderId: 'bob',
          senderName: 'Боб',
          senderAvatar: '🐻',
          kind: 'text',
          body: 'Третье',
          stickerUrl: null,
          createdAtMs: 300,
        },
      ],
    });
    expect(getSnap().hasMore).toBe(true);
    expect(getSnap().messages.map((m) => m.id)).toEqual([2, 3]);

    manager.loadOlderHistory(2);
    expect(historyCalls[1].beforeId).toBe(2);
    historyCalls[1].ack({
      ok: true,
      hasMore: false,
      messages: [
        {
          id: 1,
          roomId: 'r',
          clientMsgId: null,
          senderId: 'bob',
          senderName: 'Боб',
          senderAvatar: '🐻',
          kind: 'text',
          body: 'Первое',
          stickerUrl: null,
          createdAtMs: 100,
        },
        {
          id: 2,
          roomId: 'r',
          clientMsgId: null,
          senderId: 'bob',
          senderName: 'Боб',
          senderAvatar: '🐻',
          kind: 'text',
          body: 'Второе',
          stickerUrl: null,
          createdAtMs: 200,
        },
      ],
    });
    expect(getSnap().hasMore).toBe(false);
    expect(getSnap().messages.map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('throttles local typing, auto-stops, and expires remote typing', () => {
    const { manager, getSnap, typingCalls } = setup();
    manager.notifyInputChanged('п');
    manager.notifyInputChanged('пр');
    expect(typingCalls).toEqual([true]);

    vi.advanceTimersByTime(2_100);
    manager.notifyInputChanged('при');
    expect(typingCalls).toEqual([true, true]);

    vi.advanceTimersByTime(3_000);
    expect(typingCalls).toEqual([true, true, false]);

    manager.handleTypingEvent({
      clientId: 'bob',
      name: 'Боб',
      avatar: '🐻',
      typing: true,
    });
    expect(getSnap().typingUsers).toHaveLength(1);
    vi.advanceTimersByTime(5_000);
    expect(getSnap().typingUsers).toHaveLength(0);
  });

  it('tracks unread count when panel is collapsed and auto-prunes reactions', () => {
    const { manager, getSnap } = setup();
    manager.setPanelOpen(false);
    manager.handleIncomingMessage({
      id: 10,
      roomId: 'r',
      clientMsgId: 'b-1',
      senderId: 'bob',
      senderName: 'Боб',
      senderAvatar: '🐻',
      kind: 'text',
      body: 'Хэй',
      stickerUrl: null,
      createdAtMs: 1000,
    });
    manager.handleIncomingMessage({
      id: 11,
      roomId: 'r',
      clientMsgId: null,
      senderId: null,
      senderName: 'Система',
      senderAvatar: '🎬',
      kind: 'system',
      body: 'Боб поставил(а) паузу на 00:10',
      stickerUrl: null,
      createdAtMs: 1100,
    });
    expect(getSnap().unreadCount).toBe(1);
    manager.setPanelOpen(true);
    expect(getSnap().unreadCount).toBe(0);

    for (let i = 0; i < 20; i += 1) {
      manager.handleReactionBurst({
        id: `rx-${i}`,
        emoji: '🔥',
        senderId: 'bob',
        senderName: 'Боб',
        senderAvatar: '🐻',
        createdAtMs: Date.now(),
      });
    }
    expect(getSnap().reactions).toHaveLength(16);
    vi.advanceTimersByTime(2_400);
    expect(getSnap().reactions).toHaveLength(0);
  });
});

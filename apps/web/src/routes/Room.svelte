<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    Check,
    Copy,
    Hand,
    Link2,
    Lock,
    Maximize2,
    MessageSquare,
    Minimize2,
    Pause,
    Play,
    RotateCcw,
    RotateCw,
    Users,
    Wifi,
    WifiOff,
  } from '@lucide/svelte';
  import {
    parseVideoUrl,
    type CustomSticker,
    type Participant,
    type ParticipantStatus,
    type ReactionEmoji,
    type RoomState,
  } from '@watch-together/shared';
  import BrandMark from '../components/BrandMark.svelte';
  import SyncDiagnosticsPanel from '../components/SyncDiagnosticsPanel.svelte';
  import VideoStage from '../components/VideoStage.svelte';
  import {
    fetchRoomMeta,
    fetchRoomStickers,
    uploadRoomSticker,
    verifyRoomPassword,
  } from '../lib/api';
  import { ChatManager, type ChatSnapshot } from '../lib/chat/chatManager';
  import ChatPanel from '../lib/chat/ChatPanel.svelte';
  import {
    createFullscreenController,
    type FullscreenController,
    type FullscreenMode,
  } from '../lib/fullscreen';
  import {
    isDebugModeEnabled,
    SyncDiagnostics,
  } from '../lib/diagnostics/syncDiagnostics';
  import { createLazyPlayerAdapter } from '../lib/players/createPlayerAdapter';
  import type { PlayerAdapter, PlayerError } from '../lib/players/types';
  import { loadProfile } from '../lib/profile';
  import { createRoomSocket, type RoomSocket } from '../lib/socket/roomSocket';
  import { ClockSync } from '../lib/sync/clockSync';
  import { SyncController } from '../lib/sync/syncController';
  import { observeViewport, type ViewportState } from '../lib/viewport';

  type Props = {
    roomId: string;
    onNavigateHome: () => void;
  };

  let { roomId, onNavigateHome }: Props = $props();

  const profile = loadProfile();
  let videoEl = $state<HTMLVideoElement | null>(null);
  let embedEl = $state<HTMLDivElement | null>(null);
  let theaterEl = $state<HTMLDivElement | null>(null);

  let loadingMeta = $state(true);
  let fatalError = $state('');
  let needsPassword = $state(false);
  let passwordInput = $state('');
  let passwordError = $state('');
  let activePassword = $state<string | undefined>(undefined);

  let connected = $state(false);
  let joinedRoom = $state(false);
  let joinedPlayback = $state(false);
  let autoplayBlocked = $state(false);
  let playerUnresponsive = $state(false);
  let adblockHintDismissed = $state(false);
  let holding = $state(false);
  let copied = $state(false);
  let sourceBarOpen = $state(true);
  let lastPlayingState = false;

  let roomState = $state<RoomState | null>(null);
  let participants = $state<Participant[]>([]);
  let sourceInput = $state('');
  let sourceError = $state('');
  let playerError = $state<PlayerError | null>(null);

  let driftSec = $state(0);
  let minRttMs = $state(0);

  let chatOpen = $state(true);
  let landscapeChatOpen = $state(false);
  let chatState = $state<ChatSnapshot>({
    messages: [],
    hasMore: false,
    loadingHistory: false,
    typingUsers: [],
    reactions: [],
    unreadCount: 0,
  });
  let customStickers = $state<CustomSticker[]>([]);
  let uploadingSticker = $state(false);
  let stickerUploadError = $state('');

  let viewportState = $state<ViewportState>({
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    keyboardInset: 0,
    keyboardOpen: false,
    compactLandscape: false,
  });
  let fullscreenMode = $state<FullscreenMode>('none');
  let controlsIdle = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  let socket: RoomSocket | null = null;
  let clockSync: ClockSync | null = null;
  let adapter: PlayerAdapter | null = null;
  let controller: SyncController | null = null;
  let chatManager: ChatManager | null = null;
  let fullscreenCtrl: FullscreenController | null = null;
  let stopViewportObserver: (() => void) | null = null;
  let clockSynced = $state(false);
  let initialClockSyncPromise: Promise<{ offsetMs: number; minRttMs: number }> | null = null;

  type DiagnosticsWindow = Window & {
    __watchTogetherDiagnostics?: SyncDiagnostics;
  };

  const debugEnabled = isDebugModeEnabled();
  let diagnostics = $state<SyncDiagnostics | null>(null);

  let waitingParticipants = $derived.by(() => {
    const ids = new Set(roomState?.waitingFor ?? []);
    return participants.filter((p) => ids.has(p.id));
  });

  let roomActive = $derived(joinedRoom && !loadingMeta && !fatalError && !needsPassword);
  let isCompactLandscape = $derived(roomActive && viewportState.compactLandscape);
  let isFullscreen = $derived(fullscreenMode !== 'none');
  let isImmersive = $derived(isCompactLandscape || isFullscreen);
  let isDesktopLayout = $derived(viewportState.width >= 1024);
  let isFullBleedVideo = $derived(isCompactLandscape || (isFullscreen && isDesktopLayout));
  let showSourceBar = $derived(
    roomActive && !isImmersive && (!roomState?.source || sourceBarOpen),
  );
  let chatVariant = $derived<'sidebar' | 'portrait' | 'overlay'>(
    isCompactLandscape ? 'overlay' : isDesktopLayout ? 'sidebar' : 'portrait',
  );
  let useMobilePortraitLock = $derived(
    roomActive && !debugEnabled && !isCompactLandscape && !isFullscreen,
  );
  let showControlsBar = $derived(
    !(
      (viewportState.keyboardOpen || viewportState.height <= 580) &&
      !isCompactLandscape &&
      !isFullscreen &&
      !debugEnabled &&
      !isDesktopLayout
    ),
  );

  function syncChatVisibility(): void {
    const visible = isCompactLandscape
      ? landscapeChatOpen
      : isDesktopLayout
        ? chatOpen
        : true;
    chatManager?.setPanelOpen(visible);
  }

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleTimer(): void {
    clearIdleTimer();
    const canDim =
      Boolean(roomState?.playing) &&
      joinedPlayback &&
      !autoplayBlocked &&
      waitingParticipants.length === 0 &&
      !landscapeChatOpen &&
      !showSourceBar;
    if (!canDim) {
      controlsIdle = false;
      return;
    }
    idleTimer = setTimeout(() => {
      controlsIdle = true;
    }, 3_500);
  }

  function handleTheaterActivity(): void {
    if (controlsIdle) {
      controlsIdle = false;
    }
    scheduleIdleTimer();
  }

  function statusLabel(status: ParticipantStatus): string {
    switch (status) {
      case 'in_room':
        return 'в комнате';
      case 'watching':
        return 'смотрит';
      case 'buffering':
        return 'буферизует';
      case 'ad':
        return 'реклама';
      case 'disconnected':
        return 'отключился';
    }
  }

  function statusClass(status: ParticipantStatus): string {
    switch (status) {
      case 'watching':
        return 'text-ok';
      case 'buffering':
      case 'ad':
        return 'text-accent';
      case 'disconnected':
        return 'text-danger';
      default:
        return 'text-muted';
    }
  }

  function teardownRealtime(): void {
    chatManager?.destroy();
    chatManager = null;
    controller?.destroy();
    controller = null;
    adapter?.destroy();
    adapter = null;
    clockSync?.stop();
    clockSync = null;
    clockSynced = false;
    initialClockSyncPromise = null;
    diagnostics?.detachMedia();
    socket?.disconnect();
    socket = null;
  }

  function ensurePlayerController(): boolean {
    if (!videoEl || !socket || !clockSync || !clockSynced || controller) return false;
    const diag = diagnostics;
    const rawAdapter = createLazyPlayerAdapter({
      getVideoElement: () => videoEl,
      getEmbedContainer: () => embedEl,
      onDebug: diag ? (evt) => diag.recordAdapterDebug(evt) : undefined,
    });
    if (diag) {
      diag.attachVideo(videoEl);
      adapter = diag.instrumentAdapter(rawAdapter);
    } else {
      adapter = rawAdapter;
    }
    controller = new SyncController(adapter, clockSync, {
      sendCommand: (cmd) => {
        diagnostics?.recordCommandSent(cmd);
        socket?.emit('sync:command', cmd, (res) => {
          diagnostics?.recordCommandAck(cmd, res);
          if (!res.ok && res.state) {
            roomState = res.state;
            void controller?.applyRoomState(res.state);
          }
        });
      },
      sendBuffering: (buffering) => {
        diagnostics?.recordReportedBuffering(buffering);
        socket?.emit('sync:buffering', { buffering });
      },
      sendAd: (inAd) => {
        diagnostics?.recordEvent('sync:ad_sent', { inAd });
        socket?.emit('sync:ad', { inAd });
      },
      requestState: () => {
        diagnostics?.recordEvent('sync:request_state_sent');
        socket?.emit('sync:requestState');
      },
      onAutoplayBlocked: (blocked) => {
        diagnostics?.recordAutoplayBlocked(blocked);
        autoplayBlocked = blocked;
      },
      onError: (err) => {
        if (err) {
          diagnostics?.recordPlayerError(err.code, err);
        }
        playerError = err;
      },
      onPlayerUnresponsive: (unresponsive) => {
        diagnostics?.recordEvent('player:unresponsive', { unresponsive });
        playerUnresponsive = unresponsive;
        if (unresponsive) {
          adblockHintDismissed = false;
        }
      },
      onTelemetry: (t) => {
        diagnostics?.recordTelemetry(t);
        driftSec = t.driftSec;
        minRttMs = t.minRttMs;
      },
    });
    diagnostics?.recordControllerCreated();
    if (roomState) {
      void controller.applyRoomState(roomState);
    }
    return true;
  }

  async function loadCustomStickers(pwd?: string): Promise<void> {
    const res = await fetchRoomStickers(roomId, pwd ?? activePassword);
    if (res.ok) {
      customStickers = res.stickers;
    }
  }

  function ensureChatManager(): ChatManager | null {
    if (!socket) return null;
    if (chatManager) return chatManager;
    chatManager = new ChatManager({
      selfId: profile.clientId,
      selfName: profile.name,
      selfAvatar: profile.avatar,
      transport: {
        sendChat: (payload, ack) => {
          socket?.emit('chat:send', payload, ack);
        },
        fetchHistory: (payload, ack) => {
          socket?.emit('chat:history', payload, ack);
        },
        sendTyping: (typing) => {
          socket?.emit('chat:typing', { typing });
        },
        sendReaction: (emoji, ack) => {
          socket?.emit('reaction:send', { emoji }, ack);
        },
      },
      onChange: (snap) => {
        chatState = snap;
      },
    });
    syncChatVisibility();
    return chatManager;
  }

  function joinSocketRoom(pwd?: string): void {
    if (!socket) return;
    socket.emit(
      'room:join',
      {
        roomId,
        clientId: profile.clientId,
        name: profile.name,
        avatar: profile.avatar,
        password: pwd,
      },
      (ack) => {
        diagnostics?.recordRoomJoinAck(ack);
        if (!ack.ok) {
          if (ack.code === 'WRONG_PASSWORD') {
            needsPassword = true;
            passwordError = ack.message;
          } else {
            fatalError = ack.message;
          }
          return;
        }
        needsPassword = false;
        passwordError = '';
        fatalError = '';
        joinedRoom = true;
        roomState = ack.snapshot.state;
        participants = ack.snapshot.participants;
        sourceInput = ack.snapshot.state.source?.url ?? '';
        sourceBarOpen = !ack.snapshot.state.source;
        lastPlayingState = ack.snapshot.state.playing;

        const chat = ensureChatManager();
        chat?.loadInitialHistory();
        void loadCustomStickers(pwd ?? activePassword);

        const currentClockSync = clockSync;
        const syncStartPerf = diagnostics ? performance.now() : 0;
        const syncPromise = clockSync?.syncNow() ?? null;
        initialClockSyncPromise = syncPromise;
        void syncPromise?.then((result) => {
          if (clockSync !== currentClockSync) return;
          if (diagnostics && result) {
            diagnostics.recordClockSyncCompleted(
              'room_join',
              result,
              performance.now() - syncStartPerf,
            );
          }
          clockSynced = true;
          clockSync?.startPeriodic();
          const created = ensurePlayerController();
          if (!created && roomState) {
            void controller?.applyRoomState(roomState);
          }
          if (joinedPlayback) {
            socket?.emit('participant:watching', { watching: true });
            if (controller && !controller.isJoinedPlayback()) {
              void controller.joinPlayback();
            }
          }
        });
      },
    );
  }

  function connectSocket(pwd?: string): void {
    teardownRealtime();
    socket = createRoomSocket();
    const diag = diagnostics;
    if (diag) {
      clockSync = new ClockSync(
        (clientSentMs) =>
          new Promise((resolve, reject) => {
            if (!socket || !socket.connected) {
              reject(new Error('Нет соединения'));
              return;
            }
            const perfStart = performance.now();
            const timer = setTimeout(() => {
              diag.recordPingTimeout(clientSentMs);
              reject(new Error('Таймаут ping'));
            }, 4_000);
            socket.emit('sync:ping', { clientSentMs }, (res) => {
              clearTimeout(timer);
              const t1 = Date.now();
              const rttDateMs = Math.max(0, t1 - clientSentMs);
              const rttPerfMs = Math.max(0, performance.now() - perfStart);
              diag.recordPing({
                clientSentMs,
                serverMs: res.serverMs,
                rttDateMs,
                rttPerfMs,
                sampleOffsetMs: res.serverMs - (clientSentMs + rttDateMs / 2),
              });
              resolve(res);
            });
          }),
        {
          onUpdate: (offsetMs, nextMinRttMs) => {
            diag.recordClockSyncUpdate(offsetMs, nextMinRttMs);
          },
        },
      );
      diag.attachClockSync(clockSync);
    } else {
      clockSync = new ClockSync(
        (clientSentMs) =>
          new Promise((resolve, reject) => {
            if (!socket || !socket.connected) {
              reject(new Error('Нет соединения'));
              return;
            }
            const timer = setTimeout(() => reject(new Error('Таймаут ping')), 4_000);
            socket.emit('sync:ping', { clientSentMs }, (res) => {
              clearTimeout(timer);
              resolve(res);
            });
          }),
      );
    }

    socket.on('connect', () => {
      connected = true;
      diagnostics?.recordSocketConnect();
      joinSocketRoom(pwd ?? activePassword);
    });

    socket.on('disconnect', (reason) => {
      connected = false;
      diagnostics?.recordSocketDisconnect(reason);
    });

    if (diag) {
      socket.on('connect_error', (err) => {
        diag.recordSocketError('connect_error', err.message);
      });
    }

    socket.on('room:state', (payload) => {
      diagnostics?.recordRoomStateEvent(payload);
      roomState = payload.state;
      if (payload.reason === 'load' && payload.state.source) {
        sourceInput = payload.state.source.url;
        holding = false;
        sourceBarOpen = false;
      }
      if (payload.reason === 'continue_without_waiting') {
        holding = false;
      }
      if (payload.state.playing && !lastPlayingState && payload.state.source) {
        sourceBarOpen = false;
      }
      lastPlayingState = payload.state.playing;
      scheduleIdleTimer();
      if (clockSynced) {
        ensurePlayerController();
        void controller?.applyRoomState(payload.state);
      }
    });

    socket.on('room:participants', (payload) => {
      participants = payload.participants;
      const self = payload.participants.find((p) => p.id === profile.clientId);
      if (self) {
        holding = self.waitingReasons.manual;
      }
    });

    socket.on('room:error', (err) => {
      diagnostics?.recordSocketError(err.code, err.message);
      fatalError = err.message;
    });

    socket.on('chat:message', (payload) => {
      ensureChatManager()?.handleIncomingMessage(payload.message);
    });

    socket.on('chat:typing', (payload) => {
      ensureChatManager()?.handleTypingEvent(payload);
    });

    socket.on('reaction:burst', (payload) => {
      ensureChatManager()?.handleReactionBurst(payload);
    });
  }

  async function initRoom(): Promise<void> {
    loadingMeta = true;
    fatalError = '';
    const meta = await fetchRoomMeta(roomId);
    loadingMeta = false;
    if (!meta.ok) {
      fatalError = meta.error;
      return;
    }
    if (meta.data.hasPassword) {
      let cachedPwd: string | null = null;
      try {
        cachedPwd = sessionStorage.getItem(`wt_room_pwd_${roomId}`);
      } catch {
        cachedPwd = null;
      }
      if (cachedPwd) {
        const verified = await verifyRoomPassword(roomId, cachedPwd);
        if (verified.ok) {
          activePassword = cachedPwd;
          needsPassword = false;
          connectSocket(cachedPwd);
          return;
        }
        try {
          sessionStorage.removeItem(`wt_room_pwd_${roomId}`);
        } catch {
          // Ignore sessionStorage failures.
        }
      }
      needsPassword = true;
      return;
    }
    connectSocket();
  }

  async function handlePasswordSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    passwordError = '';
    const pwd = passwordInput.trim();
    if (!pwd) {
      passwordError = 'Введите пароль.';
      return;
    }
    const res = await verifyRoomPassword(roomId, pwd);
    if (!res.ok) {
      passwordError = res.error;
      return;
    }
    activePassword = pwd;
    try {
      sessionStorage.setItem(`wt_room_pwd_${roomId}`, pwd);
    } catch {
      // Ignore sessionStorage failures.
    }
    needsPassword = false;
    connectSocket(pwd);
  }

  async function handleLoadSource(rawUrl: string): Promise<void> {
    sourceError = '';
    const parsed = parseVideoUrl(rawUrl);
    if (!parsed.ok) {
      sourceError = parsed.error;
      return;
    }
    if (!clockSynced && initialClockSyncPromise) {
      await initialClockSyncPromise;
    }
    ensurePlayerController();
    controller?.userLoad(parsed.source);
    sourceBarOpen = false;
  }

  async function handleJoinPlayback(): Promise<void> {
    if (!clockSynced && initialClockSyncPromise) {
      await initialClockSyncPromise;
    }
    ensurePlayerController();
    diagnostics?.recordJoinPlaybackClicked();
    joinedPlayback = true;
    socket?.emit('participant:watching', { watching: true });
    await controller?.joinPlayback();
    scheduleIdleTimer();
  }

  async function handleRetryPlay(): Promise<void> {
    diagnostics?.recordEvent('user:retry_play');
    await controller?.retryPlay();
  }

  function handleTogglePlay(): void {
    if (!roomState?.source) return;
    handleTheaterActivity();
    if (roomState.playing) {
      controller?.userPause();
    } else {
      controller?.userPlay();
    }
  }

  function handleSeekBy(deltaSec: number): void {
    if (!adapter || !roomState?.source) return;
    handleTheaterActivity();
    controller?.userSeek(adapter.getTime() + deltaSec);
  }

  function handleToggleHold(): void {
    const next = !holding;
    holding = next;
    handleTheaterActivity();
    diagnostics?.recordEvent('user:hold_toggled', { holding: next });
    socket?.emit('sync:hold', { holding: next });
  }

  function handleContinueWithoutWaiting(): void {
    diagnostics?.recordEvent('user:continue_without_waiting');
    socket?.emit('sync:continueWithoutWaiting');
  }

  function setChatOpen(open: boolean): void {
    chatOpen = open;
    syncChatVisibility();
  }

  function setLandscapeChatOpen(open: boolean): void {
    landscapeChatOpen = open;
    if (open) {
      controlsIdle = false;
    }
    syncChatVisibility();
    scheduleIdleTimer();
  }

  async function handleToggleFullscreen(): Promise<void> {
    handleTheaterActivity();
    await fullscreenCtrl?.toggle();
  }

  function handleSendChatText(text: string): boolean {
    return ensureChatManager()?.sendText(text) ?? false;
  }

  function handleSendChatSticker(url: string, label: string): boolean {
    return ensureChatManager()?.sendSticker(url, label) ?? false;
  }

  function handleSendReaction(emoji: ReactionEmoji): void {
    ensureChatManager()?.sendReaction(emoji);
  }

  async function handleUploadSticker(file: File): Promise<void> {
    stickerUploadError = '';
    uploadingSticker = true;
    const res = await uploadRoomSticker(roomId, file, activePassword);
    uploadingSticker = false;
    if (!res.ok) {
      stickerUploadError = res.error;
      return;
    }
    customStickers = [res.sticker, ...customStickers.filter((s) => s.id !== res.sticker.id)];
  }

  async function handleCopyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 2_000);
    } catch {
      // Fallback: leave link selectable in address bar.
    }
  }

  $effect(() => {
    if (videoEl && joinedRoom && clockSynced && socket && clockSync && !controller) {
      ensurePlayerController();
    }
  });

  $effect(() => {
    void isCompactLandscape;
    void isDesktopLayout;
    void chatOpen;
    void landscapeChatOpen;
    syncChatVisibility();
  });

  $effect(() => {
    void roomState?.playing;
    void joinedPlayback;
    void autoplayBlocked;
    void waitingParticipants.length;
    void showSourceBar;
    scheduleIdleTimer();
  });

  onMount(() => {
    if (debugEnabled) {
      const diag = new SyncDiagnostics({
        roomId,
        clientId: profile.clientId,
        clientName: profile.name,
      });
      diagnostics = diag;
      if (typeof window !== 'undefined') {
        (window as DiagnosticsWindow).__watchTogetherDiagnostics = diag;
      }
    }
    stopViewportObserver = observeViewport((next) => {
      viewportState = next;
      if (!next.compactLandscape && landscapeChatOpen) {
        landscapeChatOpen = false;
      }
    });
    fullscreenCtrl = createFullscreenController(
      () => theaterEl,
      (mode) => {
        fullscreenMode = mode;
        scheduleIdleTimer();
      },
    );
    void initRoom();
  });

  onDestroy(() => {
    clearIdleTimer();
    stopViewportObserver?.();
    stopViewportObserver = null;
    fullscreenCtrl?.destroy();
    fullscreenCtrl = null;
    teardownRealtime();
    if (diagnostics) {
      diagnostics.destroy();
      if (typeof window !== 'undefined') {
        const win = window as DiagnosticsWindow;
        if (win.__watchTogetherDiagnostics === diagnostics) {
          delete win.__watchTogetherDiagnostics;
        }
      }
    }
  });
</script>

<div
  class={useMobilePortraitLock
    ? 'flex h-[var(--vvh,100dvh)] w-full flex-col overflow-hidden bg-bg lg:mx-auto lg:h-auto lg:min-h-dvh lg:max-w-7xl lg:gap-3 lg:overflow-visible lg:px-6 lg:py-4'
    : 'mx-auto flex min-h-dvh w-full max-w-7xl flex-col gap-3 px-3 py-3 sm:px-6 lg:py-4'}
>
  <header
    class="safe-top shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-2.5 py-1.5 transition-opacity duration-200 motion-reduce:transition-none lg:rounded-2xl lg:border lg:px-4 lg:py-2.5 {isImmersive
      ? 'hidden'
      : 'flex'} {controlsIdle ? 'lg:opacity-50 lg:hover:opacity-100 lg:focus-within:opacity-100' : ''}"
  >
    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        onclick={onNavigateHome}
        aria-label="На главную"
        class="flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-surface-2 transition-colors duration-150 hover:border-accent"
      >
        <BrandMark size={24} />
      </button>
      <div class="flex items-center gap-1.5 text-[13px]">
        {#if connected}
          <Wifi size={16} class="text-ok" />
          <span class="hidden text-muted sm:inline">В сети</span>
        {:else}
          <WifiOff size={16} class="text-danger" />
          <span class="hidden text-danger sm:inline">Нет связи</span>
        {/if}
      </div>
    </div>

    <div
      class="cinema-scroll flex min-w-0 flex-1 items-center justify-center gap-2 overflow-x-auto px-1"
      data-testid="participants-list"
    >
      <Users size={15} class="hidden shrink-0 text-muted sm:block" />
      {#each participants as p (p.id)}
        <div
          class="flex shrink-0 items-center gap-1.5 rounded-lg bg-surface-2 px-2 py-1 text-[13px] whitespace-nowrap"
          data-testid={`participant-${p.id === profile.clientId ? 'self' : 'partner'}`}
        >
          <span>{p.avatar}</span>
          <span class="font-medium text-ink">{p.name}</span>
          <span class="hidden sm:inline {statusClass(p.status)}">· {statusLabel(p.status)}</span>
        </div>
      {/each}
    </div>

    <div class="flex shrink-0 items-center gap-1.5">
      {#if roomActive && roomState?.source}
        <button
          type="button"
          onclick={() => {
            sourceBarOpen = !sourceBarOpen;
          }}
          aria-label="Сменить видео"
          aria-pressed={sourceBarOpen}
          data-testid="toggle-source-bar-btn"
          class="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-[13px] font-medium transition-colors duration-150 {sourceBarOpen
            ? 'border-accent bg-accent/15 text-accent'
            : 'border-border bg-surface-2 text-ink hover:border-accent'}"
        >
          <Link2 size={16} />
          <span class="hidden md:inline">Видео</span>
        </button>
      {/if}
      <button
        type="button"
        onclick={handleCopyLink}
        data-testid="copy-link-btn"
        aria-label="Скопировать ссылку"
        class="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface-2 px-2.5 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent sm:px-3"
      >
        {#if copied}
          <Check size={16} class="text-ok" />
          <span class="hidden sm:inline">Скопировано</span>
        {:else}
          <Copy size={16} />
          <span class="hidden sm:inline">Ссылка</span>
        {/if}
      </button>
    </div>
  </header>

  {#if !connected && roomActive && !isImmersive}
    <div
      role="status"
      data-testid="connection-lost-banner"
      class="flex shrink-0 items-center gap-2 border-b border-danger/40 bg-danger/10 px-4 py-2 text-[13px] text-danger lg:rounded-xl lg:border"
    >
      <WifiOff size={15} class="shrink-0" />
      <span>Связь потеряна. Переподключаемся к комнате…</span>
    </div>
  {/if}

  {#if loadingMeta}
    <div
      data-testid="room-loading"
      class="flex flex-col gap-4 lg:flex-row lg:items-start"
      aria-busy="true"
      aria-label="Загружаем комнату"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div class="cinema-skeleton h-12 rounded-2xl border border-border/60"></div>
        <div class="cinema-skeleton aspect-video w-full rounded-2xl border border-border/60"></div>
        <div class="cinema-skeleton h-14 rounded-2xl border border-border/60"></div>
      </div>
      <div class="cinema-skeleton h-96 w-full rounded-2xl border border-border/60 lg:h-[520px] lg:w-[340px] lg:shrink-0"></div>
    </div>
  {:else if fatalError}
    <div
      role="alert"
      data-testid="room-error"
      class="mx-auto my-auto flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-danger/50 bg-danger/10 p-8 text-center"
    >
      <p class="text-[15px] text-danger">{fatalError}</p>
      <button
        type="button"
        onclick={onNavigateHome}
        class="min-h-11 rounded-xl border border-border bg-surface-2 px-5 text-[14px] font-medium text-ink transition-colors duration-150 hover:border-accent"
      >
        Вернуться на главную
      </button>
    </div>
  {:else if needsPassword}
    <form
      onsubmit={handlePasswordSubmit}
      class="mx-auto my-auto flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border bg-surface p-6"
    >
      <div class="flex items-center gap-2 text-ink">
        <Lock size={18} class="text-accent" />
        <h1 class="text-lg font-medium">Комната защищена паролем</h1>
      </div>
      <input
        type="password"
        bind:value={passwordInput}
        placeholder="Введите пароль комнаты"
        data-testid="room-password-input"
        class="min-h-11 rounded-xl border border-border bg-bg px-3.5 text-base text-ink transition-colors duration-150 outline-none focus:border-accent sm:text-[15px]"
      />
      {#if passwordError}
        <p role="alert" data-testid="password-error" class="text-[13px] text-danger">
          {passwordError}
        </p>
      {/if}
      <button
        type="submit"
        data-testid="room-password-submit"
        class="min-h-11 rounded-xl bg-accent px-4 text-[15px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover"
      >
        Войти в комнату
      </button>
    </form>
  {:else}
    {#if showSourceBar}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          handleLoadSource(sourceInput);
        }}
        class="flex shrink-0 flex-col gap-2 border-b border-border bg-surface px-3 py-2 sm:flex-row lg:rounded-2xl lg:border lg:border-border lg:bg-transparent lg:p-0"
      >
        <input
          type="text"
          bind:value={sourceInput}
          placeholder="YouTube, VK Видео, Rutube, .mp4/.m3u8 или код <iframe>"
          data-testid="source-url-input"
          class="min-h-11 flex-1 rounded-xl border border-border bg-bg px-3.5 text-base text-ink transition-colors duration-150 outline-none focus:border-accent sm:text-[14px] lg:bg-surface"
        />
        <div class="flex gap-2">
          <button
            type="submit"
            data-testid="load-source-btn"
            class="min-h-11 flex-1 rounded-xl bg-accent px-4 text-[14px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover sm:flex-none"
          >
            Загрузить
          </button>
          <button
            type="button"
            onclick={() => {
              sourceInput = '/test-video.mp4';
              handleLoadSource('/test-video.mp4');
            }}
            data-testid="load-test-video-btn"
            class="min-h-11 flex-1 rounded-xl border border-border bg-surface-2 px-4 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent sm:flex-none"
          >
            Тестовое видео
          </button>
        </div>
      </form>
    {/if}

    {#if sourceError && !isImmersive}
      <p role="alert" class="shrink-0 px-3 text-[13px] text-danger lg:px-0">{sourceError}</p>
    {/if}

    <div
      bind:this={theaterEl}
      data-testid="theater-shell"
      onpointermove={handleTheaterActivity}
      onpointerdown={handleTheaterActivity}
      role="presentation"
      class={isFullscreen
        ? isCompactLandscape
          ? `theater-shell ${fullscreenMode === 'pseudo' ? 'theater-pseudo-fullscreen' : 'h-[100dvh] w-screen'} relative overflow-hidden bg-black`
          : `theater-shell ${fullscreenMode === 'pseudo' ? 'theater-pseudo-fullscreen' : 'h-[100dvh] w-screen'} flex flex-col overflow-hidden bg-bg lg:flex-row`
        : isCompactLandscape
          ? 'theater-shell fixed inset-0 z-30 h-[var(--vvh,100dvh)] w-screen overflow-hidden bg-black'
          : 'theater-shell flex min-h-0 flex-1 flex-col lg:flex-row lg:items-start lg:gap-4'}
    >
      <div
        class={isCompactLandscape
          ? 'relative h-full w-full'
          : isFullscreen
            ? 'flex min-h-0 min-w-0 flex-1 flex-col bg-black'
            : 'flex shrink-0 flex-col lg:min-w-0 lg:flex-1 lg:gap-3'}
      >
        <div
          class={isFullBleedVideo
            ? 'min-h-0 flex-1'
            : 'w-full px-0 lg:px-0'}
        >
          <VideoStage
            bind:videoEl
            bind:embedEl
            sourceKind={roomState?.source?.kind ?? null}
            sourceUrl={roomState?.source?.url ?? null}
            hasSource={roomState?.source !== null && roomState?.source !== undefined}
            {joinedPlayback}
            {autoplayBlocked}
            playerUnresponsive={playerUnresponsive && !adblockHintDismissed}
            {waitingParticipants}
            reactions={chatState.reactions}
            fillContainer={isFullBleedVideo}
            error={playerError}
            onJoinPlayback={handleJoinPlayback}
            onRetryPlay={handleRetryPlay}
            onContinueWithoutWaiting={handleContinueWithoutWaiting}
            onQuickTestVideo={() => {
              sourceInput = '/test-video.mp4';
              void handleLoadSource('/test-video.mp4');
            }}
            onDismissUnresponsiveHint={() => {
              adblockHintDismissed = true;
            }}
          />
        </div>

        {#if showControlsBar}
          <div
            class={isCompactLandscape
              ? `safe-x safe-bottom absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent pt-6 pb-2 transition-opacity duration-200 motion-reduce:transition-none ${controlsIdle || landscapeChatOpen ? 'pointer-events-none opacity-0' : 'opacity-100'}`
              : `flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto border-t border-border bg-surface px-2 py-1.5 sm:flex-wrap sm:gap-2 lg:rounded-2xl lg:border lg:px-4 lg:py-2.5 ${isFullscreen ? 'safe-bottom shrink-0 rounded-none border-x-0 border-b-0' : ''}`}
          >
            <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onclick={handleTogglePlay}
                disabled={!roomState?.source || !joinedPlayback}
                data-testid="toggle-play-btn"
                aria-label={roomState?.playing ? 'Пауза' : 'Воспроизвести'}
                class="flex min-h-11 items-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover disabled:opacity-40 sm:px-4 sm:text-[14px]"
              >
                {#if roomState?.playing}
                  <Pause size={17} />
                  <span>Пауза</span>
                {:else}
                  <Play size={17} />
                  <span class="sm:hidden">Пуск</span>
                  <span class="hidden sm:inline">Воспроизвести</span>
                {/if}
              </button>
              <button
                type="button"
                onclick={() => handleSeekBy(-10)}
                disabled={!roomState?.source || !joinedPlayback}
                data-testid="seek-back-btn"
                aria-label="Назад на 10 секунд"
                class="flex min-h-11 items-center gap-1 rounded-xl border border-border bg-surface-2 px-2 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent disabled:opacity-40 sm:px-3"
              >
                <RotateCcw size={15} />
                <span>−10</span>
              </button>
              <button
                type="button"
                onclick={() => handleSeekBy(10)}
                disabled={!roomState?.source || !joinedPlayback}
                data-testid="seek-forward-btn"
                aria-label="Вперёд на 10 секунд"
                class="flex min-h-11 items-center gap-1 rounded-xl border border-border bg-surface-2 px-2 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent disabled:opacity-40 sm:px-3"
              >
                <RotateCw size={15} />
                <span>+10</span>
              </button>
              <button
                type="button"
                onclick={handleToggleHold}
                disabled={!roomState?.source}
                data-testid="hold-btn"
                aria-label={holding ? 'Снять ожидание' : 'Подожди меня'}
                class="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-[13px] font-medium transition-colors duration-150 disabled:opacity-40 sm:px-3 {holding
                  ? 'border-accent bg-accent/18 text-accent'
                  : 'border-border bg-surface-2 text-ink hover:border-accent'}"
              >
                <Hand size={16} />
                <span class="hidden sm:inline">{holding ? 'Снять ожидание' : 'Подожди меня'}</span>
              </button>
              {#if !chatOpen && !isCompactLandscape}
                <button
                  type="button"
                  onclick={() => setChatOpen(true)}
                  data-testid="chat-expand-btn"
                  class="hidden min-h-11 items-center gap-1.5 rounded-xl border border-border bg-surface-2 px-3 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent lg:flex"
                >
                  <MessageSquare size={16} />
                  <span>Чат</span>
                  {#if chatState.unreadCount > 0}
                    <span
                      data-testid="chat-unread-badge"
                      class="rounded-full bg-accent px-1.5 py-0.5 text-[11px] leading-none font-semibold text-bg tabular-nums"
                    >
                      {chatState.unreadCount}
                    </span>
                  {/if}
                </button>
              {/if}
            </div>

            <div class="flex items-center gap-2">
              <div
                class="hidden items-center gap-3 text-xs text-muted tabular-nums sm:flex"
                data-testid="sync-debug"
              >
                <span>seq: {roomState?.seq ?? 0}</span>
                <span>расхождение: {driftSec.toFixed(2)} с</span>
                <span>RTT: {Math.round(minRttMs)} мс</span>
              </div>

              {#if isCompactLandscape}
                <button
                  type="button"
                  onclick={() => setLandscapeChatOpen(!landscapeChatOpen)}
                  aria-label="Чат"
                  aria-pressed={landscapeChatOpen}
                  data-testid="landscape-chat-toggle-btn"
                  class="flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-surface/85 px-3 text-[13px] font-medium text-ink backdrop-blur-sm transition-colors duration-150 hover:border-accent"
                >
                  <MessageSquare size={16} />
                  <span>Чат</span>
                  {#if !landscapeChatOpen && chatState.unreadCount > 0}
                    <span
                      data-testid="chat-unread-badge"
                      class="rounded-full bg-accent px-1.5 py-0.5 text-[11px] leading-none font-semibold text-bg tabular-nums"
                    >
                      {chatState.unreadCount}
                    </span>
                  {/if}
                </button>
              {/if}

              <button
                type="button"
                onclick={handleToggleFullscreen}
                aria-label={isFullscreen ? 'Выйти из полного экрана' : 'На весь экран'}
                aria-pressed={isFullscreen}
                data-testid="fullscreen-btn"
                class="flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-surface-2 text-ink transition-colors duration-150 hover:border-accent"
              >
                {#if isFullscreen}
                  <Minimize2 size={17} />
                {:else}
                  <Maximize2 size={17} />
                {/if}
              </button>
            </div>
          </div>
        {/if}
      </div>

      <div
        class={isCompactLandscape
          ? `absolute inset-y-0 right-0 z-30 w-[min(340px,84vw)] transition-transform duration-200 motion-reduce:transition-none ${landscapeChatOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`
          : chatOpen
            ? `flex min-h-0 flex-1 flex-col lg:w-[340px] lg:flex-none lg:shrink-0 ${isFullscreen ? 'lg:h-full' : ''}`
            : 'flex min-h-0 flex-1 flex-col lg:hidden'}
      >
        <ChatPanel
          messages={chatState.messages}
          selfId={profile.clientId}
          hasMore={chatState.hasMore}
          loadingHistory={chatState.loadingHistory}
          typingUsers={chatState.typingUsers}
          {customStickers}
          {uploadingSticker}
          {stickerUploadError}
          variant={chatVariant}
          inFullscreen={isFullscreen}
          onSendText={handleSendChatText}
          onSendSticker={handleSendChatSticker}
          onRetryMessage={(id) => chatManager?.retryMessage(id)}
          onLoadOlder={() => chatManager?.loadOlderHistory()}
          onInputTyping={(value) => chatManager?.notifyInputChanged(value)}
          onSendReaction={handleSendReaction}
          onUploadSticker={handleUploadSticker}
          onRefreshCustomStickers={() => void loadCustomStickers()}
          onCollapseDesktop={() => setChatOpen(false)}
          onCloseOverlay={() => setLandscapeChatOpen(false)}
        />
      </div>
    </div>
  {/if}

  {#if diagnostics && !isImmersive}
    <SyncDiagnosticsPanel {diagnostics} />
  {/if}
</div>

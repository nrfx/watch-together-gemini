import type { VideoSource } from '@watch-together/shared';
import type {
  PlayerAdapter,
  PlayerError,
  PlayerEventMap,
  PlayerEventName,
  PlayerPlaybackState,
} from './types';

export type RutubeAdapterOptions = {
  readyTimeoutMs?: number;
  autoplayTimeoutMs?: number;
  watchdogIntervalMs?: number;
  stallThresholdMs?: number;
};

type ListenerStore = {
  [K in PlayerEventName]: Set<PlayerEventMap[K]>;
};

type PendingLoad = {
  token: number;
  resolve: () => void;
  reject: (err: Error) => void;
};

type PendingPlay = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

type RutubeCommandType = 'player:play' | 'player:pause' | 'player:setCurrentTime';
type PlaybackStatus = 'idle' | 'playing' | 'paused' | 'stopped' | 'ended';

const RUTUBE_ORIGIN = 'https://rutube.ru';
const DEFAULT_READY_TIMEOUT_MS = 15_000;
const DEFAULT_AUTOPLAY_TIMEOUT_MS = 3_500;
const DEFAULT_WATCHDOG_INTERVAL_MS = 500;
const DEFAULT_STALL_THRESHOLD_MS = 2_000;
const SEEK_TOLERANCE_SEC = 1.5;

function createDomError(name: 'AbortError' | 'NotAllowedError', message: string): Error {
  return new DOMException(message, name);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatRutubeError(data: Record<string, unknown>): PlayerError {
  const rawCode =
    typeof data.code === 'string' && data.code.trim() !== ''
      ? data.code.trim()
      : typeof data.code === 'number' && Number.isFinite(data.code)
        ? String(data.code)
        : typeof data.type === 'string' && data.type.trim() !== ''
          ? data.type.trim()
          : 'UNKNOWN';
  const rawText =
    typeof data.text === 'string' && data.text.trim() !== ''
      ? data.text.trim()
      : typeof data.message === 'string'
        ? data.message.trim()
        : '';

  if (rawCode === 'blocked_by_copyright') {
    return {
      code: 'RUTUBE_blocked_by_copyright',
      message: 'Видео Rutube недоступно в вашем регионе или скрыто правообладателем.',
    };
  }

  return {
    code: `RUTUBE_${rawCode}`,
    message: rawText
      ? `Ошибка Rutube (${rawCode}): ${rawText}`
      : `Ошибка плеера Rutube (${rawCode}).`,
  };
}

export class RutubePlayerAdapter implements PlayerAdapter {
  readonly #container: HTMLElement;
  readonly #readyTimeoutMs: number;
  readonly #autoplayTimeoutMs: number;
  readonly #watchdogIntervalMs: number;
  readonly #stallThresholdMs: number;
  readonly #listeners: ListenerStore = {
    ready: new Set(),
    play: new Set(),
    pause: new Set(),
    seek: new Set(),
    buffering: new Set(),
    ad: new Set(),
    ended: new Set(),
    error: new Set(),
  };

  #iframe: HTMLIFrameElement | null = null;
  #messageListenerAttached = false;
  #watchdogTimer: ReturnType<typeof setInterval> | null = null;
  #readyTimer: ReturnType<typeof setTimeout> | null = null;
  #pendingLoad: PendingLoad | null = null;
  #pendingPlay: PendingPlay | null = null;

  #loadToken = 0;
  #destroyed = false;
  #ready = false;
  #state: PlaybackStatus = 'idle';
  #intendedPlaying = false;
  #pendingSeekTarget: number | null = null;
  #suppressGuardPause = false;
  #inAd = false;
  #buffering = false;
  #playerSeeking = false;
  #forwardTickStreak = 0;
  #forwardTickStartSec: number | null = null;
  #currentTime = 0;
  #duration = 0;
  #volume = 1;
  #muted = false;
  #hasTimeUpdate = false;
  #lastTimeUpdateMs = 0;
  #playOptionsLoaded = false;
  #fatalError: string | null = null;

  readonly #onMessage = (event: MessageEvent): void => {
    if (this.#destroyed || !this.#iframe) return;
    if (event.origin !== RUTUBE_ORIGIN) return;
    if (event.source === null || event.source !== this.#iframe.contentWindow) return;
    if (typeof event.data !== 'string') return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }

    const payload = asRecord(parsed);
    if (!payload || typeof payload.type !== 'string') return;

    const data = asRecord(payload.data) ?? {};
    this.#handleMessage(payload.type, data);
  };

  constructor(container: HTMLElement, options: RutubeAdapterOptions = {}) {
    this.#container = container;
    this.#readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    this.#autoplayTimeoutMs = options.autoplayTimeoutMs ?? DEFAULT_AUTOPLAY_TIMEOUT_MS;
    this.#watchdogIntervalMs = options.watchdogIntervalMs ?? DEFAULT_WATCHDOG_INTERVAL_MS;
    this.#stallThresholdMs = options.stallThresholdMs ?? DEFAULT_STALL_THRESHOLD_MS;
  }

  on<K extends PlayerEventName>(event: K, cb: PlayerEventMap[K]): () => void {
    this.#listeners[event].add(cb);
    return () => {
      this.#listeners[event].delete(cb);
    };
  }

  #emit<K extends PlayerEventName>(
    event: K,
    ...args: Parameters<PlayerEventMap[K]>
  ): void {
    for (const cb of this.#listeners[event]) {
      (cb as (...a: Parameters<PlayerEventMap[K]>) => void)(...args);
    }
  }

  #resetForwardTickTracker(): void {
    this.#forwardTickStreak = 0;
    this.#forwardTickStartSec = null;
  }

  #setBuffering(next: boolean): void {
    if (this.#buffering === next) return;
    this.#buffering = next;
    if (next) {
      if (this.#pendingPlay) {
        this.#clearPendingPlayTimer(this.#pendingPlay);
      }
    } else if (
      this.#pendingPlay &&
      !this.#inAd &&
      !this.#playerSeeking &&
      this.#pendingPlay.timer === null
    ) {
      this.#startPendingPlayTimer(this.#pendingPlay);
    }
    this.#emit('buffering', next);
  }

  #setInAd(next: boolean): void {
    if (this.#inAd === next) return;
    this.#inAd = next;
    if (next) {
      this.#setBuffering(false);
      if (this.#pendingPlay) {
        this.#clearPendingPlayTimer(this.#pendingPlay);
      }
    } else {
      this.#lastTimeUpdateMs = Date.now();
      if (this.#pendingPlay) {
        this.#sendCommand('player:play', {});
        this.#startPendingPlayTimer(this.#pendingPlay);
      }
    }
    this.#emit('ad', next);
  }

  #clearPendingPlayTimer(pending: PendingPlay): void {
    if (pending.timer !== null) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
  }

  #startPendingPlayTimer(pending: PendingPlay): void {
    this.#clearPendingPlayTimer(pending);
    if (this.#inAd || this.#buffering || this.#playerSeeking) return;
    pending.timer = setTimeout(() => {
      if (!this.#pendingPlay || this.#pendingPlay.promise !== pending.promise) return;
      this.#pendingPlay = null;
      this.#intendedPlaying = false;
      pending.reject(
        createDomError(
          'NotAllowedError',
          'Браузер заблокировал автозапуск видео Rutube. Нажмите кнопку воспроизведения.',
        ),
      );
    }, this.#autoplayTimeoutMs);
  }

  #sendCommand(type: RutubeCommandType, data: Record<string, unknown>): void {
    if (this.#destroyed || !this.#ready) return;
    const targetWindow = this.#iframe?.contentWindow;
    if (!targetWindow) return;
    targetWindow.postMessage(JSON.stringify({ type, data }), RUTUBE_ORIGIN);
  }

  #attachMessageListener(): void {
    if (this.#messageListenerAttached) return;
    window.addEventListener('message', this.#onMessage);
    this.#messageListenerAttached = true;
  }

  #detachMessageListener(): void {
    if (!this.#messageListenerAttached) return;
    window.removeEventListener('message', this.#onMessage);
    this.#messageListenerAttached = false;
  }

  #clearReadyTimer(): void {
    if (this.#readyTimer !== null) {
      clearTimeout(this.#readyTimer);
      this.#readyTimer = null;
    }
  }

  #startWatchdog(): void {
    this.#stopWatchdog();
    this.#watchdogTimer = setInterval(() => {
      if (this.#destroyed) return;
      if (this.#state === 'playing' && this.#intendedPlaying && !this.#inAd) {
        if (Date.now() - this.#lastTimeUpdateMs > this.#stallThresholdMs) {
          this.#setBuffering(true);
        }
      } else if (this.#buffering && (!this.#pendingPlay || this.#inAd)) {
        this.#setBuffering(false);
      }
    }, this.#watchdogIntervalMs);
  }

  #stopWatchdog(): void {
    if (this.#watchdogTimer !== null) {
      clearInterval(this.#watchdogTimer);
      this.#watchdogTimer = null;
    }
  }

  #resolvePendingPlay(): void {
    if (!this.#pendingPlay) return;
    const pending = this.#pendingPlay;
    this.#pendingPlay = null;
    this.#clearPendingPlayTimer(pending);
    pending.resolve();
  }

  #abortPendingPlay(message: string): void {
    if (!this.#pendingPlay) return;
    const pending = this.#pendingPlay;
    this.#pendingPlay = null;
    this.#clearPendingPlayTimer(pending);
    pending.reject(createDomError('AbortError', message));
  }

  #abortPendingLoad(message: string): void {
    this.#clearReadyTimer();
    if (!this.#pendingLoad) return;
    const pending = this.#pendingLoad;
    this.#pendingLoad = null;
    pending.reject(createDomError('AbortError', message));
  }

  #removeIframe(): void {
    if (!this.#iframe) return;
    this.#iframe.remove();
    this.#iframe = null;
  }

  #resetSession(abortMessage: string): void {
    this.#abortPendingLoad(abortMessage);
    this.#abortPendingPlay(abortMessage);
    this.#stopWatchdog();
    this.#detachMessageListener();
    this.#removeIframe();

    this.#ready = false;
    this.#state = 'idle';
    this.#intendedPlaying = false;
    this.#pendingSeekTarget = null;
    this.#suppressGuardPause = false;
    this.#inAd = false;
    this.#buffering = false;
    this.#playerSeeking = false;
    this.#resetForwardTickTracker();
    this.#currentTime = 0;
    this.#duration = 0;
    this.#volume = 1;
    this.#muted = false;
    this.#hasTimeUpdate = false;
    this.#lastTimeUpdateMs = 0;
    this.#playOptionsLoaded = false;
    this.#fatalError = null;
  }

  #clampSeek(sec: number): number {
    const safe = Math.max(0, sec);
    if (Number.isFinite(this.#duration) && this.#duration > 0.2) {
      return Math.min(safe, this.#duration - 0.1);
    }
    return safe;
  }

  #handleMessage(type: string, data: Record<string, unknown>): void {
    switch (type) {
      case 'player:ready': {
        if (this.#ready) return;
        this.#ready = true;
        this.#lastTimeUpdateMs = Date.now();
        this.#clearReadyTimer();
        this.#startWatchdog();
        this.#emit('ready');
        if (this.#pendingLoad) {
          const pending = this.#pendingLoad;
          this.#pendingLoad = null;
          pending.resolve();
        }
        return;
      }

      case 'player:changeState': {
        const rawState = data.state;
        if (rawState === 'playing') {
          if (!this.#intendedPlaying && this.#pendingSeekTarget !== null) {
            this.#suppressGuardPause = true;
            this.#sendCommand('player:pause', {});
            return;
          }
          const wasPlaying = this.#state === 'playing';
          this.#playerSeeking = false;
          this.#resetForwardTickTracker();
          this.#state = 'playing';
          this.#intendedPlaying = true;
          this.#suppressGuardPause = false;
          this.#lastTimeUpdateMs = Date.now();
          this.#setBuffering(false);
          this.#resolvePendingPlay();
          if (!wasPlaying) {
            this.#emit('play');
          }
          return;
        }

        if (rawState === 'buffering') {
          if (!this.#inAd) {
            this.#setBuffering(true);
          }
          return;
        }

        if (rawState === 'seeking') {
          this.#playerSeeking = true;
          this.#resetForwardTickTracker();
          if (this.#pendingPlay) {
            this.#clearPendingPlayTimer(this.#pendingPlay);
          }
          return;
        }

        if (rawState === 'seeked') {
          this.#playerSeeking = false;
          if (
            this.#pendingPlay &&
            !this.#inAd &&
            !this.#buffering &&
            this.#pendingPlay.timer === null
          ) {
            this.#startPendingPlayTimer(this.#pendingPlay);
          }
          return;
        }

        if (rawState === 'paused' || rawState === 'pause' || rawState === 'stopped') {
          const nextState: PlaybackStatus = rawState === 'stopped' ? 'stopped' : 'paused';
          this.#playerSeeking = false;
          this.#resetForwardTickTracker();
          this.#setBuffering(false);
          if (this.#inAd) {
            return;
          }
          if (this.#suppressGuardPause) {
            this.#suppressGuardPause = false;
            this.#intendedPlaying = false;
            return;
          }
          if (this.#pendingPlay) {
            this.#state = nextState;
            if (!this.#inAd && !this.#buffering && this.#pendingPlay.timer === null) {
              this.#startPendingPlayTimer(this.#pendingPlay);
            }
            return;
          }
          this.#intendedPlaying = false;
          if (this.#state === 'ended' || this.#state === nextState) return;
          this.#state = nextState;
          this.#emit('pause');
        }
        return;
      }

      case 'player:currentTime': {
        const time = parseFiniteNumber(data.time) ?? parseFiniteNumber(data.currentTime);
        if (time === null) return;

        const now = Date.now();
        const wasBuffering = this.#buffering;
        this.#setBuffering(false);

        if (this.#inAd) {
          this.#lastTimeUpdateMs = now;
          return;
        }

        const prevTime = this.#currentTime;
        const hadTimeUpdate = this.#hasTimeUpdate;
        this.#currentTime = Math.max(0, time);
        this.#hasTimeUpdate = true;

        const dtSec =
          this.#state === 'playing' && !wasBuffering
            ? Math.max(0, (now - this.#lastTimeUpdateMs) / 1000)
            : 0;
        const expected = prevTime + dtSec;
        this.#lastTimeUpdateMs = now;

        if (this.#pendingSeekTarget !== null) {
          if (Math.abs(this.#currentTime - this.#pendingSeekTarget) <= SEEK_TOLERANCE_SEC) {
            this.#pendingSeekTarget = null;
            this.#playerSeeking = false;
            this.#resetForwardTickTracker();
            if (
              this.#pendingPlay &&
              !this.#inAd &&
              !this.#buffering &&
              this.#pendingPlay.timer === null
            ) {
              this.#startPendingPlayTimer(this.#pendingPlay);
            }
            this.#emit('seek', this.#currentTime);
            return;
          }
          if (hadTimeUpdate && Math.abs(this.#currentTime - expected) > SEEK_TOLERANCE_SEC) {
            // User manually scrubbed elsewhere before the pending programmatic seek finished.
            this.#pendingSeekTarget = null;
            this.#suppressGuardPause = false;
            this.#playerSeeking = false;
            this.#resetForwardTickTracker();
            this.#emit('seek', this.#currentTime);
            return;
          }
          return;
        }

        if (hadTimeUpdate && Math.abs(this.#currentTime - expected) > SEEK_TOLERANCE_SEC) {
          this.#resetForwardTickTracker();
          this.#emit('seek', this.#currentTime);
          return;
        }

        if (hadTimeUpdate && this.#state !== 'playing') {
          const step = this.#currentTime - prevTime;
          if (step > 0.05 && step <= SEEK_TOLERANCE_SEC) {
            if (this.#forwardTickStartSec === null) {
              this.#forwardTickStartSec = prevTime;
              this.#forwardTickStreak = 1;
            } else {
              this.#forwardTickStreak += 1;
            }
            if (
              this.#forwardTickStreak >= 2 &&
              this.#currentTime - this.#forwardTickStartSec >= 0.4
            ) {
              this.#resetForwardTickTracker();
              this.#playerSeeking = false;
              this.#state = 'playing';
              this.#intendedPlaying = true;
              this.#suppressGuardPause = false;
              this.#resolvePendingPlay();
              this.#emit('play');
            }
          } else {
            this.#resetForwardTickTracker();
          }
        }
        return;
      }

      case 'player:durationChange': {
        const duration = parseFiniteNumber(data.duration);
        if (duration !== null && duration >= 0) {
          this.#duration = duration;
        }
        return;
      }

      case 'player:adStart': {
        this.#setInAd(true);
        return;
      }

      case 'player:adEnd': {
        this.#setInAd(false);
        return;
      }

      case 'player:rollState': {
        if (data.state === 'play') {
          this.#setInAd(true);
        } else if (data.state === 'complete') {
          this.#setInAd(false);
        }
        return;
      }

      case 'player:volumeChange': {
        const volume = parseFiniteNumber(data.volume);
        if (volume !== null) {
          this.#volume = Math.min(1, Math.max(0, volume));
        }
        if (typeof data.muted === 'boolean') {
          this.#muted = data.muted;
        }
        return;
      }

      case 'player:playOptionLoaded':
      case 'player:playOptionsLoaded': {
        this.#playOptionsLoaded = true;
        return;
      }

      case 'player:buffering': {
        // Rutube sends buffered ranges here, not stall status; the watchdog handles stalls.
        return;
      }

      case 'player:playComplete': {
        this.#playerSeeking = false;
        this.#resetForwardTickTracker();
        this.#setBuffering(false);
        this.#setInAd(false);
        this.#state = 'ended';
        this.#intendedPlaying = false;
        this.#pendingSeekTarget = null;
        this.#suppressGuardPause = false;
        this.#emit('ended');
        return;
      }

      case 'player:error': {
        const err = formatRutubeError(data);
        if (data.fatal === true) {
          this.#fatalError = err.message;
        }
        this.#setBuffering(false);
        this.#emit('error', err);
        if (this.#pendingLoad) {
          const pending = this.#pendingLoad;
          this.#pendingLoad = null;
          this.#clearReadyTimer();
          pending.reject(new Error(err.message));
        }
        if (data.fatal === true) {
          this.#abortPendingPlay(err.message);
        }
        return;
      }

      default:
        return;
    }
  }

  async load(source: VideoSource): Promise<void> {
    if (this.#destroyed) return;
    const token = ++this.#loadToken;
    this.#resetSession('Загрузка видео Rutube прервана.');

    const embedUrl = source.embedUrl;
    if (!embedUrl) {
      const err: PlayerError = {
        code: 'RUTUBE_INVALID_SOURCE',
        message: 'Не указана ссылка для встраивания видео Rutube.',
      };
      this.#emit('error', err);
      throw new Error(err.message);
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute(
      'allow',
      'clipboard-write; autoplay; fullscreen; picture-in-picture',
    );
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('src', embedUrl);
    if (iframe.src !== embedUrl) {
      iframe.src = embedUrl;
    }
    if (iframe.style) {
      iframe.style.width = '100%';
      iframe.style.height = '100%';
      iframe.style.border = '0';
    }

    this.#iframe = iframe;
    this.#attachMessageListener();
    this.#container.appendChild(iframe);

    await new Promise<void>((resolve, reject) => {
      this.#pendingLoad = { token, resolve, reject };
      this.#readyTimer = setTimeout(() => {
        if (this.#destroyed || this.#pendingLoad?.token !== token) return;
        this.#pendingLoad = null;
        this.#readyTimer = null;
        const err: PlayerError = {
          code: 'RUTUBE_TIMEOUT',
          message: 'Превышено время ожидания загрузки плеера Rutube.',
        };
        this.#emit('error', err);
        reject(new Error(err.message));
      }, this.#readyTimeoutMs);
    });
  }

  play(): Promise<void> {
    if (this.#destroyed) {
      return Promise.reject(createDomError('AbortError', 'Плеер Rutube уничтожен.'));
    }
    if (!this.#ready) {
      return Promise.reject(new Error('Плеер Rutube ещё не готов.'));
    }
    if (this.#fatalError !== null) {
      return Promise.reject(createDomError('AbortError', this.#fatalError));
    }
    if (this.#state === 'playing' && this.#intendedPlaying) {
      return Promise.resolve();
    }
    if (this.#pendingPlay) {
      return this.#pendingPlay.promise;
    }

    this.#intendedPlaying = true;
    this.#suppressGuardPause = false;

    let resolvePlay!: () => void;
    let rejectPlay!: (err: Error) => void;
    const promise = new Promise<void>((resolve, reject) => {
      resolvePlay = resolve;
      rejectPlay = reject;
    });

    const pending: PendingPlay = {
      promise,
      resolve: resolvePlay,
      reject: rejectPlay,
      timer: null,
    };
    this.#pendingPlay = pending;

    if (!this.#inAd) {
      this.#startPendingPlayTimer(pending);
      this.#sendCommand('player:play', {});
    }
    return promise;
  }

  pause(): void {
    this.#abortPendingPlay('Воспроизведение отменено паузой.');
    this.#intendedPlaying = false;
    this.#suppressGuardPause = false;
    this.#setBuffering(false);
    this.#sendCommand('player:pause', {});
  }

  seek(sec: number): void {
    if (this.#destroyed || !this.#ready || !Number.isFinite(sec)) return;
    const clamped = this.#clampSeek(sec);
    this.#pendingSeekTarget = clamped;
    this.#sendCommand('player:setCurrentTime', { time: clamped });
  }

  getTime(): number {
    return this.#currentTime;
  }

  getDuration(): number {
    return this.#duration;
  }

  getPlaybackState(): PlayerPlaybackState {
    return {
      paused: this.#state !== 'playing',
      readyState: !this.#ready ? 0 : this.#buffering ? 2 : 4,
      playbackRate: 1,
      seeking: this.#pendingSeekTarget !== null,
    };
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#loadToken += 1;
    this.#resetSession('Плеер Rutube уничтожен.');
    for (const set of Object.values(this.#listeners)) {
      set.clear();
    }
  }
}

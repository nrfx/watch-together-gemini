import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '@watch-together/shared';
import { RutubePlayerAdapter } from './rutubeAdapter';
import type { PlayerError } from './types';

type MessageListener = (event: MessageEvent) => void;

class FakeContentWindow {
  readonly postMessage = vi.fn<(message: unknown, targetOrigin: string) => void>();
}

class FakeElement {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly style: Record<string, string> = {};
  parent: FakeElement | null = null;
  src = '';
  contentWindow: FakeContentWindow | null = null;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    if (this.tagName === 'IFRAME') {
      this.contentWindow = new FakeContentWindow();
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'src') {
      this.src = value;
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx !== -1) {
      this.parent.children.splice(idx, 1);
    }
    this.parent = null;
  }
}

class FakeWindow {
  readonly listeners = new Set<MessageListener>();
  readonly addEventListener = vi.fn((type: string, cb: MessageListener) => {
    if (type === 'message') {
      this.listeners.add(cb);
    }
  });
  readonly removeEventListener = vi.fn((type: string, cb: MessageListener) => {
    if (type === 'message') {
      this.listeners.delete(cb);
    }
  });

  dispatchMessage(event: {
    origin: string;
    source: unknown;
    data: unknown;
  }): void {
    for (const cb of [...this.listeners]) {
      cb(event as MessageEvent);
    }
  }
}

const PUBLIC_SOURCE: VideoSource = {
  kind: 'rutube',
  url: 'https://rutube.ru/video/abc123def/',
  embedUrl: 'https://rutube.ru/play/embed/abc123def',
  videoId: 'abc123def',
  originalInput: 'https://rutube.ru/video/abc123def/',
};

const PRIVATE_SOURCE: VideoSource = {
  kind: 'rutube',
  url: 'https://rutube.ru/video/private/xyz789/?p=secretKey_1',
  embedUrl: 'https://rutube.ru/play/embed/xyz789/?p=secretKey_1',
  videoId: 'xyz789',
  hash: 'secretKey_1',
  originalInput: 'https://rutube.ru/video/private/xyz789/?p=secretKey_1',
};

describe('RutubePlayerAdapter', () => {
  let fakeWindow: FakeWindow;
  let container: FakeElement;
  let createdIframes: FakeElement[];

  function emitFromIframe(
    iframe: FakeElement,
    type: string,
    data: Record<string, unknown> = {},
  ): void {
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: iframe.contentWindow,
      data: JSON.stringify({ type, data }),
    });
  }

  async function loadAndReady(
    adapter: RutubePlayerAdapter,
    source: VideoSource = PUBLIC_SOURCE,
  ): Promise<FakeElement> {
    const loadPromise = adapter.load(source);
    const iframe = createdIframes.at(-1)!;
    emitFromIframe(iframe, 'player:ready', { videoId: source.videoId });
    await loadPromise;
    return iframe;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T04:00:00Z'));

    fakeWindow = new FakeWindow();
    container = new FakeElement('div');
    createdIframes = [];

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        const el = new FakeElement(tag);
        if (el.tagName === 'IFRAME') {
          createdIframes.push(el);
        }
        return el;
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('creates a fresh iframe with required attributes and preserves private /?p= URL', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);

    const firstIframe = await loadAndReady(adapter, PRIVATE_SOURCE);
    expect(firstIframe.src).toBe('https://rutube.ru/play/embed/xyz789/?p=secretKey_1');
    expect(firstIframe.getAttribute('src')).toBe(
      'https://rutube.ru/play/embed/xyz789/?p=secretKey_1',
    );
    expect(firstIframe.getAttribute('allow')).toBe(
      'clipboard-write; autoplay; fullscreen; picture-in-picture',
    );
    expect(firstIframe.getAttribute('allowfullscreen')).toBe('');
    expect(firstIframe.getAttribute('referrerpolicy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(container.children).toEqual([firstIframe]);

    const secondIframe = await loadAndReady(adapter, PUBLIC_SOURCE);
    expect(secondIframe).not.toBe(firstIframe);
    expect(container.children).toEqual([secondIframe]);
    expect(firstIframe.parent).toBeNull();
    expect(secondIframe.src).toBe('https://rutube.ru/play/embed/abc123def');

    adapter.destroy();
  });

  it('rejects and emits RUTUBE_INVALID_SOURCE when embedUrl is missing', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const errors: PlayerError[] = [];
    adapter.on('error', (err) => errors.push(err));

    await expect(
      adapter.load({
        kind: 'rutube',
        url: 'https://rutube.ru/video/abc/',
        originalInput: 'https://rutube.ru/video/abc/',
      }),
    ).rejects.toThrow(/Rutube/);

    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('RUTUBE_INVALID_SOURCE');
    adapter.destroy();
  });

  it('strictly filters messages by origin, source, string type, and valid JSON', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const readySpy = vi.fn();
    const playSpy = vi.fn();
    const errorSpy = vi.fn();
    adapter.on('ready', readySpy);
    adapter.on('play', playSpy);
    adapter.on('error', errorSpy);

    const loadPromise = adapter.load(PUBLIC_SOURCE);
    const iframe = createdIframes[0]!;
    const otherWindow = new FakeContentWindow();

    // Wrong origin
    fakeWindow.dispatchMessage({
      origin: 'https://evil.example',
      source: iframe.contentWindow,
      data: JSON.stringify({ type: 'player:ready', data: {} }),
    });
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru.evil.com',
      source: iframe.contentWindow,
      data: JSON.stringify({ type: 'player:ready', data: {} }),
    });
    fakeWindow.dispatchMessage({
      origin: 'http://rutube.ru',
      source: iframe.contentWindow,
      data: JSON.stringify({ type: 'player:ready', data: {} }),
    });
    // Wrong or null source
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: otherWindow,
      data: JSON.stringify({ type: 'player:ready', data: {} }),
    });
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: null,
      data: JSON.stringify({ type: 'player:ready', data: {} }),
    });
    // Non-string data
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: iframe.contentWindow,
      data: { type: 'player:ready', data: {} },
    });
    // Malformed JSON and non-object JSON
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: iframe.contentWindow,
      data: '{bad json',
    });
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: iframe.contentWindow,
      data: JSON.stringify('player:ready'),
    });
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: iframe.contentWindow,
      data: JSON.stringify({ data: {} }),
    });

    expect(readySpy).not.toHaveBeenCalled();

    emitFromIframe(iframe, 'player:ready');
    await loadPromise;
    expect(readySpy).toHaveBeenCalledTimes(1);

    // Duplicate player:ready should be ignored
    emitFromIframe(iframe, 'player:ready');
    expect(readySpy).toHaveBeenCalledTimes(1);

    // Wrong source after ready ignored
    fakeWindow.dispatchMessage({
      origin: 'https://rutube.ru',
      source: otherWindow,
      data: JSON.stringify({ type: 'player:changeState', data: { state: 'playing' } }),
    });
    expect(playSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    adapter.destroy();
  });

  it('gates outgoing commands until player:ready and sends JSON strings to https://rutube.ru', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const loadPromise = adapter.load(PUBLIC_SOURCE);
    const iframe = createdIframes[0]!;
    const spy = iframe.contentWindow!.postMessage;

    await expect(adapter.play()).rejects.toThrow();
    adapter.pause();
    adapter.seek(15);
    expect(spy).not.toHaveBeenCalled();
    expect(adapter.getPlaybackState().seeking).toBe(false);

    emitFromIframe(iframe, 'player:ready');
    await loadPromise;

    const playPromise = adapter.play();
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:play', data: {} }),
      'https://rutube.ru',
    );
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await playPromise;

    adapter.pause();
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:pause', data: {} }),
      'https://rutube.ru',
    );

    adapter.seek(42.5);
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:setCurrentTime', data: { time: 42.5 } }),
      'https://rutube.ru',
    );

    adapter.destroy();
  });

  it('times out load() with RUTUBE_TIMEOUT and Russian error message', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement, {
      readyTimeoutMs: 1_234,
    });
    const errors: PlayerError[] = [];
    adapter.on('error', (err) => errors.push(err));

    const loadPromise = adapter.load(PUBLIC_SOURCE);
    const expectation = expect(loadPromise).rejects.toThrow(/время ожидания.*Rutube/i);

    await vi.advanceTimersByTimeAsync(1_234);
    await expectation;

    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('RUTUBE_TIMEOUT');
    expect(errors[0]?.message).toMatch(/Rutube/);

    adapter.destroy();
  });

  it('handles play(), immediate resolve when playing, 3.5s autoplay NotAllowedError, and AbortError on pause/load/destroy', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const plays: number[] = [];
    const pauses: number[] = [];
    adapter.on('play', () => plays.push(1));
    adapter.on('pause', () => pauses.push(1));

    const iframe = await loadAndReady(adapter);

    // play() resolves on playing state
    const p1 = adapter.play();
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await expect(p1).resolves.toBeUndefined();
    expect(plays).toEqual([1]);

    // play() resolves immediately if already playing without sending another command
    const callsBefore = iframe.contentWindow!.postMessage.mock.calls.length;
    await expect(adapter.play()).resolves.toBeUndefined();
    expect(iframe.contentWindow!.postMessage).toHaveBeenCalledTimes(callsBefore);

    // pause() emits on player changeState
    adapter.pause();
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    expect(pauses).toEqual([1]);

    // 3.5s autoplay fallback rejects with NotAllowedError
    const blockedPlay = adapter.play();
    const blockedCheck = expect(blockedPlay).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    await vi.advanceTimersByTimeAsync(3_500);
    await blockedCheck;

    // AbortError on pause()
    const abortedByPause = adapter.play();
    const pauseAbortCheck = expect(abortedByPause).rejects.toMatchObject({
      name: 'AbortError',
    });
    adapter.pause();
    await pauseAbortCheck;

    // AbortError on load()
    const abortedByLoad = adapter.play();
    const loadAbortCheck = expect(abortedByLoad).rejects.toMatchObject({
      name: 'AbortError',
    });
    const reloadPromise = adapter.load(PRIVATE_SOURCE);
    await loadAbortCheck;

    // AbortError on destroy() for pending load
    const reloadAbortCheck = expect(reloadPromise).rejects.toMatchObject({
      name: 'AbortError',
    });
    adapter.destroy();
    await reloadAbortCheck;

    // AbortError on destroy() for pending play
    const adapter2 = new RutubePlayerAdapter(container as unknown as HTMLElement);
    await loadAndReady(adapter2);
    const abortedByDestroy = adapter2.play();
    const destroyAbortCheck = expect(abortedByDestroy).rejects.toMatchObject({
      name: 'AbortError',
    });
    adapter2.destroy();
    await destroyAbortCheck;
  });

  it('re-pauses immediately and suppresses play/pause events on paused-seek auto-play', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const plays: number[] = [];
    const pauses: number[] = [];
    adapter.on('play', () => plays.push(1));
    adapter.on('pause', () => pauses.push(1));

    const iframe = await loadAndReady(adapter);
    const spy = iframe.contentWindow!.postMessage;

    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    expect(pauses).toEqual([1]);

    adapter.seek(30);
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:setCurrentTime', data: { time: 30 } }),
      'https://rutube.ru',
    );

    // Rutube auto-plays after seek while paused
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:pause', data: {} }),
      'https://rutube.ru',
    );
    expect(plays).toEqual([]);
    expect(adapter.getPlaybackState().paused).toBe(true);

    // Follow-up paused echo from our re-pause guard should not emit duplicate pause
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    expect(pauses).toEqual([1]);

    // User-initiated play inside iframe (when no pendingSeekTarget) must emit play
    emitFromIframe(iframe, 'player:currentTime', { time: 30.2 });
    expect(adapter.getPlaybackState().seeking).toBe(false);
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    expect(plays).toEqual([1]);
    expect(adapter.getPlaybackState().paused).toBe(false);

    adapter.destroy();
  });

  it('clamps seek targets, ignores stale ticks during seek, and detects user seeks', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const seeks: number[] = [];
    adapter.on('seek', (t) => seeks.push(t));

    const iframe = await loadAndReady(adapter);
    const spy = iframe.contentWindow!.postMessage;

    // Very short duration (<= 0.2) does not subtract 0.1
    emitFromIframe(iframe, 'player:durationChange', { duration: 0.2 });
    expect(adapter.getDuration()).toBe(0.2);
    adapter.seek(5);
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:setCurrentTime', data: { time: 5 } }),
      'https://rutube.ru',
    );
    emitFromIframe(iframe, 'player:currentTime', { time: 5 });
    expect(seeks).toEqual([5]);

    // Normal duration (> 0.2) clamps to [0, duration - 0.1]
    emitFromIframe(iframe, 'player:durationChange', { duration: 100 });
    expect(adapter.getDuration()).toBe(100);

    adapter.seek(-10);
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:setCurrentTime', data: { time: 0 } }),
      'https://rutube.ru',
    );

    adapter.seek(120);
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:setCurrentTime', data: { time: 99.9 } }),
      'https://rutube.ru',
    );
    expect(adapter.getPlaybackState().seeking).toBe(true);

    // Stale pre-seek time tick near previous time (5s) is ignored
    emitFromIframe(iframe, 'player:currentTime', { time: 5.4 });
    expect(seeks).toEqual([5]);
    expect(adapter.getPlaybackState().seeking).toBe(true);

    // Arrival within 1.5s clears pending target and emits seek
    emitFromIframe(iframe, 'player:currentTime', { time: 99.0 });
    expect(seeks).toEqual([5, 99.0]);
    expect(adapter.getPlaybackState().seeking).toBe(false);
    expect(adapter.getTime()).toBe(99.0);

    // Normal playback tick does not trigger seek
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:currentTime', { time: 10 });
    expect(seeks).toEqual([5, 99.0, 10]); // Jump from 99 -> 10 while playing detected as seek
    vi.advanceTimersByTime(1_000);
    emitFromIframe(iframe, 'player:currentTime', { time: 11.2 });
    expect(seeks).toEqual([5, 99.0, 10]);

    // User seek while playing
    vi.advanceTimersByTime(500);
    emitFromIframe(iframe, 'player:currentTime', { time: 40 });
    expect(seeks).toEqual([5, 99.0, 10, 40]);

    // User seek while paused
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    vi.advanceTimersByTime(5_000);
    emitFromIframe(iframe, 'player:currentTime', { time: 40.5 });
    expect(seeks).toEqual([5, 99.0, 10, 40]);
    emitFromIframe(iframe, 'player:currentTime', { time: 50 });
    expect(seeks).toEqual([5, 99.0, 10, 40, 50]);

    adapter.destroy();
  });

  it('ignores player:buffering ranges and uses the 2s watchdog for stall detection and clearing', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const buffering: boolean[] = [];
    const seeks: number[] = [];
    adapter.on('buffering', (b) => buffering.push(b));
    adapter.on('seek', (t) => seeks.push(t));

    const iframe = await loadAndReady(adapter);

    // player:buffering range payload must not toggle buffering flag
    emitFromIframe(iframe, 'player:buffering', { range: [{ start: 0, end: 12 }] });
    emitFromIframe(iframe, 'player:buffering', { range: [] });
    expect(buffering).toEqual([]);

    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:currentTime', { time: 10 });

    // At exactly 2000ms threshold, strict > means no stall yet
    await vi.advanceTimersByTimeAsync(2_000);
    expect(buffering).toEqual([]);

    // At 2500ms, watchdog triggers buffering true (once)
    await vi.advanceTimersByTimeAsync(500);
    expect(buffering).toEqual([true]);
    expect(adapter.getPlaybackState().readyState).toBe(2);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(buffering).toEqual([true]);

    // Recovery via player:currentTime clears buffering and avoids false seek
    emitFromIframe(iframe, 'player:currentTime', { time: 10.2 });
    expect(buffering).toEqual([true, false]);
    expect(seeks).toEqual([]);
    expect(adapter.getPlaybackState().readyState).toBe(4);

    // Stall cleared by pause
    await vi.advanceTimersByTimeAsync(2_500);
    expect(buffering).toEqual([true, false, true]);
    adapter.pause();
    expect(buffering).toEqual([true, false, true, false]);

    // No stall while paused
    await vi.advanceTimersByTimeAsync(5_000);
    expect(buffering).toEqual([true, false, true, false]);

    // Stall cleared by ad
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(buffering).toEqual([true, false, true, false, true]);
    emitFromIframe(iframe, 'player:adStart');
    expect(buffering).toEqual([true, false, true, false, true, false]);

    // Stall cleared by player:changeState paused
    emitFromIframe(iframe, 'player:adEnd');
    await vi.advanceTimersByTimeAsync(2_500);
    expect(buffering).toEqual([true, false, true, false, true, false, true]);
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    expect(buffering).toEqual([true, false, true, false, true, false, true, false]);

    adapter.destroy();
  });

  it('handles adStart, adEnd, rollState, volumeChange strings, and both playOption(s)Loaded spellings', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const ads: boolean[] = [];
    const buffering: boolean[] = [];
    const seeks: number[] = [];
    const errors: PlayerError[] = [];
    adapter.on('ad', (v) => ads.push(v));
    adapter.on('buffering', (v) => buffering.push(v));
    adapter.on('seek', (t) => seeks.push(t));
    adapter.on('error', (e) => errors.push(e));

    const iframe = await loadAndReady(adapter);
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:currentTime', { time: 20 });

    // Ad lifecycle via adStart / adEnd and deduplicated rollState
    emitFromIframe(iframe, 'player:adStart');
    emitFromIframe(iframe, 'player:rollState', { type: 'midroll', state: 'play' });
    expect(ads).toEqual([true]);

    // During ad, watchdog must not trigger buffering and ad currentTime must not overwrite/seek
    await vi.advanceTimersByTimeAsync(5_000);
    emitFromIframe(iframe, 'player:currentTime', { time: 2 });
    expect(buffering).toEqual([]);
    expect(seeks).toEqual([]);
    expect(adapter.getTime()).toBe(20);

    emitFromIframe(iframe, 'player:rollState', { type: 'midroll', state: 'complete' });
    emitFromIframe(iframe, 'player:adEnd');
    expect(ads).toEqual([true, false]);

    // Secondary rollState-only ad cycle
    emitFromIframe(iframe, 'player:rollState', { type: 'postroll', state: 'play' });
    emitFromIframe(iframe, 'player:rollState', { type: 'postroll', state: 'complete' });
    expect(ads).toEqual([true, false, true, false]);

    // String & number volumeChange and invalid values should be handled safely
    emitFromIframe(iframe, 'player:volumeChange', { volume: '0.65', muted: false });
    emitFromIframe(iframe, 'player:volumeChange', { volume: 0.25, muted: true });
    emitFromIframe(iframe, 'player:volumeChange', { volume: '', muted: false });
    emitFromIframe(iframe, 'player:volumeChange', { volume: 'invalid' });

    // Both spellings of playOption(s)Loaded
    emitFromIframe(iframe, 'player:playOptionLoaded', { options: {} });
    emitFromIframe(iframe, 'player:playOptionsLoaded', { options: {} });

    expect(errors).toEqual([]);
    adapter.destroy();
  });

  it('emits ended on player:playComplete and handles player:error before and after ready', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const ended: number[] = [];
    const errors: PlayerError[] = [];
    const pauses: number[] = [];
    adapter.on('ended', () => ended.push(1));
    adapter.on('error', (err) => errors.push(err));
    adapter.on('pause', () => pauses.push(1));

    // player:error while waiting for ready rejects pending load
    const failingLoad = adapter.load(PUBLIC_SOURCE);
    const firstIframe = createdIframes.at(-1)!;
    emitFromIframe(firstIframe, 'player:error', {
      code: 'FORBIDDEN',
      text: 'Видео недоступно',
    });
    await expect(failingLoad).rejects.toThrow(/FORBIDDEN.*Видео недоступно/);
    expect(errors).toEqual([
      {
        code: 'RUTUBE_FORBIDDEN',
        message: 'Ошибка Rutube (FORBIDDEN): Видео недоступно',
      },
    ]);

    // Load succeeding, then playComplete and post-ready error without text
    const iframe = await loadAndReady(adapter);
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    adapter.seek(10);
    emitFromIframe(iframe, 'player:playComplete');

    expect(ended).toEqual([1]);
    expect(adapter.getPlaybackState()).toEqual({
      paused: true,
      readyState: 4,
      playbackRate: 1,
      seeking: false,
    });

    // stopped after ended should not emit spurious pause
    emitFromIframe(iframe, 'player:changeState', { state: 'stopped' });
    expect(pauses).toEqual([]);

    emitFromIframe(iframe, 'player:error', { code: 404 });
    expect(errors[1]).toEqual({
      code: 'RUTUBE_404',
      message: 'Ошибка плеера Rutube (404).',
    });

    // Live Rutube seeking state must not emit spurious pause/play.
    const plays: number[] = [];
    adapter.on('play', () => plays.push(1));
    emitFromIframe(iframe, 'player:changeState', { state: 'seeking' });
    expect(pauses).toEqual([]);
    expect(plays).toEqual([]);

    // Live Rutube emits "pause" (without trailing "d") in player:changeState while playing.
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });
    expect(pauses).toEqual([1]);
    expect(adapter.getPlaybackState().paused).toBe(true);
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    expect(pauses).toEqual([1]);

    // Live Rutube player:currentTime may provide currentTime alongside/instead of time.
    emitFromIframe(iframe, 'player:currentTime', { currentTime: 22.5 });
    expect(adapter.getTime()).toBe(22.5);

    // Live copyright-blocked error schema: { fatal: true, type, message }.
    const adapter2 = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const copyrightErrors: PlayerError[] = [];
    adapter2.on('error', (err) => copyrightErrors.push(err));
    const iframe2 = await loadAndReady(adapter2);
    const pendingPlay = adapter2.play();
    const abortCheck = expect(pendingPlay).rejects.toMatchObject({
      name: 'AbortError',
      message: 'Видео Rutube недоступно в вашем регионе или скрыто правообладателем.',
    });
    emitFromIframe(iframe2, 'player:error', {
      fatal: true,
      type: 'blocked_by_copyright',
      message: 'This video was hidden because of copyright reasons.',
    });
    await abortCheck;
    expect(copyrightErrors).toEqual([
      {
        code: 'RUTUBE_blocked_by_copyright',
        message: 'Видео Rutube недоступно в вашем регионе или скрыто правообладателем.',
      },
    ]);
    await expect(adapter2.play()).rejects.toMatchObject({
      name: 'AbortError',
      message: 'Видео Rutube недоступно в вашем регионе или скрыто правообладателем.',
    });

    // Generic type/message fallback without code/text.
    emitFromIframe(iframe2, 'player:error', {
      fatal: false,
      type: 'network_error',
      message: 'Нет соединения',
    });
    expect(copyrightErrors[1]).toEqual({
      code: 'RUTUBE_network_error',
      message: 'Ошибка Rutube (network_error): Нет соединения',
    });

    adapter2.destroy();
    adapter.destroy();
  });

  it('reports getPlaybackState() accurately and cleans up everything on destroy()', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const readySpy = vi.fn();
    const bufferingSpy = vi.fn();
    const unsubReady = adapter.on('ready', readySpy);
    adapter.on('buffering', bufferingSpy);

    expect(adapter.getPlaybackState()).toEqual({
      paused: true,
      readyState: 0,
      playbackRate: 1,
      seeking: false,
    });

    const iframe = await loadAndReady(adapter);
    expect(readySpy).toHaveBeenCalledTimes(1);
    unsubReady();
    expect(adapter.getPlaybackState()).toEqual({
      paused: true,
      readyState: 4,
      playbackRate: 1,
      seeking: false,
    });

    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    expect(adapter.getPlaybackState()).toEqual({
      paused: false,
      readyState: 4,
      playbackRate: 1,
      seeking: false,
    });

    adapter.seek(50);
    expect(adapter.getPlaybackState().seeking).toBe(true);

    expect(fakeWindow.listeners.size).toBe(1);
    expect(container.children).toHaveLength(1);

    adapter.destroy();
    // Idempotent second destroy
    adapter.destroy();

    expect(fakeWindow.listeners.size).toBe(0);
    expect(fakeWindow.removeEventListener).toHaveBeenCalledWith(
      'message',
      expect.any(Function),
    );
    expect(container.children).toHaveLength(0);
    expect(adapter.getPlaybackState()).toEqual({
      paused: true,
      readyState: 0,
      playbackRate: 1,
      seeking: false,
    });

    // Watchdog and messages no longer fire after destroy
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bufferingSpy).not.toHaveBeenCalled();

    // Commands after destroy are rejected / ignored
    await expect(adapter.play()).rejects.toMatchObject({ name: 'AbortError' });
    const postCalls = iframe.contentWindow!.postMessage.mock.calls.length;
    adapter.pause();
    adapter.seek(10);
    expect(iframe.contentWindow!.postMessage).toHaveBeenCalledTimes(postCalls);
  });

  it('resets pending programmatic seek target when user manually seeks elsewhere and emits subsequent seeks', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const seeks: number[] = [];
    adapter.on('seek', (t) => seeks.push(t));

    const iframe = await loadAndReady(adapter);
    emitFromIframe(iframe, 'player:durationChange', { duration: 100 });
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:currentTime', { time: 5 });

    // Programmatic seek to 99.9 never arrives; player reports a nearby tick first.
    adapter.seek(120);
    expect(adapter.getPlaybackState().seeking).toBe(true);
    vi.advanceTimersByTime(500);
    emitFromIframe(iframe, 'player:currentTime', { time: 5.5 });
    expect(adapter.getPlaybackState().seeking).toBe(true);
    expect(seeks).toEqual([]);

    // User manually seeks to 40 -> must clear pending seek and emit 40.
    emitFromIframe(iframe, 'player:currentTime', { time: 40 });
    expect(adapter.getPlaybackState().seeking).toBe(false);
    expect(seeks).toEqual([40]);

    // Subsequent user seek to 75 -> must also emit 75 (not ignored).
    emitFromIframe(iframe, 'player:currentTime', { time: 75 });
    expect(seeks).toEqual([40, 75]);

    adapter.destroy();
  });

  it('pauses the 3.5s autoplay timeout during ads (adStart and rollState) and resumes it on adEnd/complete', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const iframe = await loadAndReady(adapter);

    // Scenario A: play() started -> adStart arrives at 1s -> 15s ad runs -> adEnd -> playing 1s later resolves.
    const playA = adapter.play();
    let rejectedA = false;
    void playA.catch(() => {
      rejectedA = true;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    emitFromIframe(iframe, 'player:adStart');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(rejectedA).toBe(false);

    emitFromIframe(iframe, 'player:adEnd');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rejectedA).toBe(false);
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await expect(playA).resolves.toBeUndefined();

    // Pause back down to test rollState timeout after ad ends.
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });

    // Scenario B: play() started -> rollState play -> 15s ad -> complete -> no playing for 3.5s rejects exactly at 3.5s.
    const playB = adapter.play();
    let rejectedB = false;
    const rejectCheckB = expect(playB).rejects.toMatchObject({ name: 'NotAllowedError' });
    void playB.catch(() => {
      rejectedB = true;
    });
    await vi.advanceTimersByTimeAsync(500);
    emitFromIframe(iframe, 'player:rollState', { type: 'preroll', state: 'play' });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(rejectedB).toBe(false);

    emitFromIframe(iframe, 'player:rollState', { type: 'preroll', state: 'complete' });
    await vi.advanceTimersByTimeAsync(3_499);
    expect(rejectedB).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejectCheckB;

    adapter.destroy();
  });

  it('defers autoplay timer and player:play when play() is called during an active ad and suppresses pause events during ads', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const pauses: number[] = [];
    adapter.on('pause', () => pauses.push(1));

    const iframe = await loadAndReady(adapter);
    const spy = iframe.contentWindow!.postMessage;

    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:adStart');

    // Mid-roll pause emitted during active ad must not escape to the room.
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });
    expect(pauses).toEqual([]);

    // Call play() while ad is still active (after state reset to idle/paused by pausing manually).
    emitFromIframe(iframe, 'player:adEnd');
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });
    expect(pauses).toEqual([1]);

    emitFromIframe(iframe, 'player:adStart');
    const callsBeforePlay = spy.mock.calls.length;
    const playPromise = adapter.play();
    let rejected = false;
    void playPromise.catch(() => {
      rejected = true;
    });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(rejected).toBe(false);
    expect(spy).toHaveBeenCalledTimes(callsBeforePlay);

    emitFromIframe(iframe, 'player:adEnd');
    expect(spy).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'player:play', data: {} }),
      'https://rutube.ru',
    );
    await vi.advanceTimersByTimeAsync(1_000);
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await expect(playPromise).resolves.toBeUndefined();

    adapter.destroy();
  });

  it('suppresses paused, pause, and stopped events while play() is pending without clearing intendedPlaying', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const pauses: number[] = [];
    const plays: number[] = [];
    adapter.on('pause', () => pauses.push(1));
    adapter.on('play', () => plays.push(1));

    const iframe = await loadAndReady(adapter);

    const playPromise = adapter.play();
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });
    emitFromIframe(iframe, 'player:changeState', { state: 'stopped' });
    expect(pauses).toEqual([]);

    // Subsequent playing event must still resolve pending play() and emit play.
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await expect(playPromise).resolves.toBeUndefined();
    expect(plays).toEqual([1]);

    // Once actually playing, a pause event MUST be emitted.
    emitFromIframe(iframe, 'player:changeState', { state: 'pause' });
    expect(pauses).toEqual([1]);

    adapter.destroy();
  });

  it('defers the 3.5s autoplay timeout during seeking and buffering after a far seek', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const buffering: boolean[] = [];
    adapter.on('buffering', (b) => buffering.push(b));

    const iframe = await loadAndReady(adapter);
    emitFromIframe(iframe, 'player:durationChange', { duration: 1_200 });

    adapter.seek(486);
    const playPromise = adapter.play();
    let rejected = false;
    void playPromise.catch(() => {
      rejected = true;
    });

    emitFromIframe(iframe, 'player:changeState', { state: 'seeking' });
    emitFromIframe(iframe, 'player:changeState', { state: 'buffering' });
    expect(buffering).toEqual([true]);

    await vi.advanceTimersByTimeAsync(8_000);
    expect(rejected).toBe(false);

    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    await expect(playPromise).resolves.toBeUndefined();
    expect(buffering).toEqual([true, false]);

    adapter.destroy();
  });

  it('still rejects play() with NotAllowedError 3.5s after buffering ends in paused state', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const iframe = await loadAndReady(adapter);

    const playPromise = adapter.play();
    let rejected = false;
    const rejectCheck = expect(playPromise).rejects.toMatchObject({ name: 'NotAllowedError' });
    void playPromise.catch(() => {
      rejected = true;
    });

    emitFromIframe(iframe, 'player:changeState', { state: 'buffering' });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(rejected).toBe(false);

    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });
    await vi.advanceTimersByTimeAsync(3_499);
    expect(rejected).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejectCheck;

    adapter.destroy();
  });

  it('recovers playing state and resolves pending play() on consecutive smooth forward currentTime ticks', async () => {
    const adapter = new RutubePlayerAdapter(container as unknown as HTMLElement);
    const plays: number[] = [];
    adapter.on('play', () => plays.push(1));

    const iframe = await loadAndReady(adapter);
    emitFromIframe(iframe, 'player:durationChange', { duration: 1_200 });
    emitFromIframe(iframe, 'player:changeState', { state: 'playing' });
    emitFromIframe(iframe, 'player:currentTime', { time: 486.7 });
    emitFromIframe(iframe, 'player:changeState', { state: 'paused' });

    const playCountBefore = plays.length;
    const playPromise = adapter.play();
    let rejected = false;
    void playPromise.catch(() => {
      rejected = true;
    });

    await vi.advanceTimersByTimeAsync(300);
    emitFromIframe(iframe, 'player:currentTime', { time: 487.0 });
    await vi.advanceTimersByTimeAsync(300);
    emitFromIframe(iframe, 'player:currentTime', { time: 487.3 });

    await expect(playPromise).resolves.toBeUndefined();
    expect(adapter.getPlaybackState().paused).toBe(false);
    expect(plays.length).toBeGreaterThan(playCountBefore);

    await vi.advanceTimersByTimeAsync(4_000);
    expect(rejected).toBe(false);

    adapter.destroy();
  });
});

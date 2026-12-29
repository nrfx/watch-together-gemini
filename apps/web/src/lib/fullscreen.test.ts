import { describe, expect, it, vi } from 'vitest';
import { createFullscreenController, type FullscreenMode } from './fullscreen';

function createFakeDom(opts: {
  fullscreenEnabled?: boolean;
  requestFullscreen?: () => Promise<void>;
  exitFullscreen?: () => Promise<void>;
}) {
  const docListeners = new Map<string, Set<EventListener>>();
  const winListeners = new Map<string, Set<(e: KeyboardEvent) => void>>();

  const doc = {
    fullscreenEnabled: opts.fullscreenEnabled ?? false,
    fullscreenElement: null as Element | null,
    exitFullscreen: opts.exitFullscreen ?? vi.fn(async () => {}),
    addEventListener: (type: string, cb: EventListener) => {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener: (type: string, cb: EventListener) => {
      docListeners.get(type)?.delete(cb);
    },
    dispatch: (type: string) => {
      docListeners.get(type)?.forEach((cb) => cb(new Event(type)));
    },
  } as unknown as Document & { dispatch: (type: string) => void; fullscreenElement: Element | null };

  const win = {
    addEventListener: (type: string, cb: (e: KeyboardEvent) => void) => {
      let set = winListeners.get(type);
      if (!set) {
        set = new Set();
        winListeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener: (type: string, cb: (e: KeyboardEvent) => void) => {
      winListeners.get(type)?.delete(cb);
    },
    pressKey: (key: string) => {
      winListeners.get('keydown')?.forEach((cb) => cb({ key } as KeyboardEvent));
    },
  } as unknown as Window & { pressKey: (key: string) => void };

  const el = {
    requestFullscreen: opts.requestFullscreen,
  } as unknown as HTMLElement;

  return { doc, win, el };
}

describe('createFullscreenController', () => {
  it('enters and exits native fullscreen when supported', async () => {
    const requestFullscreen = vi.fn(async () => {});
    const exitFullscreen = vi.fn(async () => {});
    const { doc, win, el } = createFakeDom({
      fullscreenEnabled: true,
      requestFullscreen,
      exitFullscreen,
    });
    const modes: FullscreenMode[] = [];
    const ctrl = createFullscreenController(
      () => el,
      (m) => modes.push(m),
      { doc, win },
    );

    expect(await ctrl.enter()).toBe('native');
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(ctrl.getMode()).toBe('native');

    await ctrl.exit();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(ctrl.getMode()).toBe('none');
    expect(modes).toEqual(['native', 'none']);
    ctrl.destroy();
  });

  it('falls back to pseudo fullscreen when fullscreenEnabled is false (iPhone Safari)', async () => {
    const { doc, win, el } = createFakeDom({ fullscreenEnabled: false });
    const modes: FullscreenMode[] = [];
    const ctrl = createFullscreenController(
      () => el,
      (m) => modes.push(m),
      { doc, win },
    );

    expect(await ctrl.toggle()).toBe('pseudo');
    expect(ctrl.getMode()).toBe('pseudo');

    win.pressKey('Escape');
    expect(ctrl.getMode()).toBe('none');
    expect(modes).toEqual(['pseudo', 'none']);
    ctrl.destroy();
  });

  it('falls back to pseudo fullscreen when native requestFullscreen rejects', async () => {
    const requestFullscreen = vi.fn(async () => {
      throw new Error('Blocked');
    });
    const { doc, win, el } = createFakeDom({
      fullscreenEnabled: true,
      requestFullscreen,
    });
    const ctrl = createFullscreenController(() => el, () => {}, { doc, win });

    expect(await ctrl.enter()).toBe('pseudo');
    expect(ctrl.getMode()).toBe('pseudo');
    ctrl.destroy();
  });
});

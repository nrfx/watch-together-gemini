export type FullscreenMode = 'none' | 'native' | 'pseudo';

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function supportsNativeFullscreen(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
  el: HTMLElement | null = null,
): boolean {
  if (!doc) return false;
  const fsDoc = doc as FullscreenDocument;
  const enabled = Boolean(fsDoc.fullscreenEnabled || fsDoc.webkitFullscreenEnabled);
  if (!enabled) return false;
  if (!el) return true;
  const fsEl = el as FullscreenElement;
  return (
    typeof fsEl.requestFullscreen === 'function' ||
    typeof fsEl.webkitRequestFullscreen === 'function'
  );
}

export type FullscreenController = {
  getMode: () => FullscreenMode;
  enter: () => Promise<FullscreenMode>;
  exit: () => Promise<void>;
  toggle: () => Promise<FullscreenMode>;
  destroy: () => void;
};

export function createFullscreenController(
  getTarget: () => HTMLElement | null,
  onChange: (mode: FullscreenMode) => void,
  deps?: { doc?: Document; win?: Window },
): FullscreenController {
  const doc = (deps?.doc ?? (typeof document !== 'undefined' ? document : undefined)) as
    | FullscreenDocument
    | undefined;
  const win = deps?.win ?? (typeof window !== 'undefined' ? window : undefined);

  let mode: FullscreenMode = 'none';

  const setMode = (next: FullscreenMode) => {
    if (mode === next) return;
    mode = next;
    onChange(mode);
  };

  const handleFullscreenChange = () => {
    if (!doc) return;
    const activeEl = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (activeEl) {
      setMode('native');
    } else if (mode === 'native') {
      setMode('none');
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && mode === 'pseudo') {
      setMode('none');
    }
  };

  doc?.addEventListener('fullscreenchange', handleFullscreenChange);
  doc?.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  win?.addEventListener('keydown', handleKeyDown);

  async function enter(): Promise<FullscreenMode> {
    const target = getTarget() as FullscreenElement | null;
    if (doc && target && supportsNativeFullscreen(doc, target)) {
      try {
        if (typeof target.requestFullscreen === 'function') {
          await target.requestFullscreen();
        } else if (typeof target.webkitRequestFullscreen === 'function') {
          await target.webkitRequestFullscreen();
        }
        setMode('native');
        return 'native';
      } catch {
        setMode('pseudo');
        return 'pseudo';
      }
    }
    setMode('pseudo');
    return 'pseudo';
  }

  async function exit(): Promise<void> {
    if (mode === 'native' && doc) {
      try {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore browser exit errors and reset local state.
      }
    }
    setMode('none');
  }

  async function toggle(): Promise<FullscreenMode> {
    if (mode === 'none') {
      return enter();
    }
    await exit();
    return 'none';
  }

  function destroy(): void {
    doc?.removeEventListener('fullscreenchange', handleFullscreenChange);
    doc?.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    win?.removeEventListener('keydown', handleKeyDown);
  }

  return {
    getMode: () => mode,
    enter,
    exit,
    toggle,
    destroy,
  };
}

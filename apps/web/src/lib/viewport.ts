export type ViewportMetrics = {
  innerHeight: number;
  innerWidth: number;
  vvHeight?: number;
  vvWidth?: number;
  vvOffsetTop?: number;
};

export type ViewportState = {
  height: number;
  width: number;
  keyboardInset: number;
  keyboardOpen: boolean;
  compactLandscape: boolean;
};

export function computeViewportState(metrics: ViewportMetrics): ViewportState {
  const height = Math.max(0, Math.round(metrics.vvHeight ?? metrics.innerHeight));
  const width = Math.max(0, Math.round(metrics.vvWidth ?? metrics.innerWidth));
  const offsetTop = metrics.vvOffsetTop ?? 0;
  const keyboardInset = Math.max(
    0,
    Math.round(metrics.innerHeight - (metrics.vvHeight ?? metrics.innerHeight) - offsetTop),
  );
  return {
    height,
    width,
    keyboardInset,
    keyboardOpen: keyboardInset > 120,
    compactLandscape: width > height && height <= 540,
  };
}

export function observeViewport(onChange: (state: ViewportState) => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  let lastKey = '';

  const apply = () => {
    const vv = window.visualViewport;
    const state = computeViewportState({
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      vvHeight: vv?.height,
      vvWidth: vv?.width,
      vvOffsetTop: vv?.offsetTop,
    });
    const nextKey = `${state.width}x${state.height}:${state.keyboardInset}:${state.compactLandscape}`;
    if (nextKey === lastKey) return;
    lastKey = nextKey;

    root.style.setProperty('--vvh', `${state.height}px`);
    root.style.setProperty('--keyboard-inset', `${state.keyboardInset}px`);
    onChange(state);
  };

  apply();

  const vv = window.visualViewport;
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);

  return () => {
    vv?.removeEventListener('resize', apply);
    vv?.removeEventListener('scroll', apply);
    window.removeEventListener('resize', apply);
    window.removeEventListener('orientationchange', apply);
    root.style.removeProperty('--vvh');
    root.style.removeProperty('--keyboard-inset');
  };
}

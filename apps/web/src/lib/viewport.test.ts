import { describe, expect, it } from 'vitest';
import { computeViewportState } from './viewport';

describe('computeViewportState', () => {
  it('detects normal mobile portrait without keyboard', () => {
    expect(
      computeViewportState({
        innerWidth: 390,
        innerHeight: 844,
        vvWidth: 390,
        vvHeight: 844,
        vvOffsetTop: 0,
      }),
    ).toEqual({
      width: 390,
      height: 844,
      keyboardInset: 0,
      keyboardOpen: false,
      compactLandscape: false,
    });
  });

  it('detects iOS Safari software keyboard shrinkage via VisualViewport', () => {
    expect(
      computeViewportState({
        innerWidth: 390,
        innerHeight: 844,
        vvWidth: 390,
        vvHeight: 520,
        vvOffsetTop: 0,
      }),
    ).toEqual({
      width: 390,
      height: 520,
      keyboardInset: 324,
      keyboardOpen: true,
      compactLandscape: false,
    });
  });

  it('detects compact phone landscape viewport', () => {
    expect(
      computeViewportState({
        innerWidth: 844,
        innerHeight: 390,
        vvWidth: 844,
        vvHeight: 390,
        vvOffsetTop: 0,
      }),
    ).toEqual({
      width: 844,
      height: 390,
      keyboardInset: 0,
      keyboardOpen: false,
      compactLandscape: true,
    });
  });

  it('does not flag desktop landscape as compact mobile landscape', () => {
    expect(
      computeViewportState({
        innerWidth: 1280,
        innerHeight: 800,
      }),
    ).toEqual({
      width: 1280,
      height: 800,
      keyboardInset: 0,
      keyboardOpen: false,
      compactLandscape: false,
    });
  });
});

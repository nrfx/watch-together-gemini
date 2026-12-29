import { expect, test, type Page } from '@playwright/test';

function trackExternalRequests(page: Page, bucket: string[], label: string): void {
  page.on('request', (req) => {
    const raw = req.url();
    if (!raw.startsWith('http://') && !raw.startsWith('https://')) return;
    try {
      const host = new URL(raw).hostname;
      if (host !== '127.0.0.1' && host !== 'localhost') {
        bucket.push(`${label}: ${raw}`);
      }
    } catch {
      bucket.push(`${label}: ${raw}`);
    }
  });
}

test('Stage 4 PWA manifest, icons, service worker, local Cyrillic font, zero CDN', async ({
  page,
  request,
}) => {
  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  trackExternalRequests(page, externalRequests, 'pwa');

  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = (await manifestRes.json()) as {
    name: string;
    short_name: string;
    display: string;
    lang: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };
  expect(manifest.name).toBe('Смотрим вместе');
  expect(manifest.display).toBe('standalone');
  expect(manifest.lang).toBe('ru');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of manifest.icons) {
    const iconRes = await request.get(icon.src);
    expect(iconRes.status(), icon.src).toBe(200);
    expect(iconRes.headers()['content-type']).toContain('image/png');
  }

  for (const asset of ['/favicon.svg', '/icons/apple-touch-icon.png', '/sw.js']) {
    const res = await request.get(asset);
    expect(res.status(), asset).toBe(200);
  }

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Кинотеатр на двоих' })).toBeVisible();

  const loadedFonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts)
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family);
  });
  expect(loadedFonts.some((f) => f.toLowerCase().includes('golos'))).toBe(true);

  const hasOverflowHome = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasOverflowHome).toBe(false);

  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('Stage 4 mobile portrait, keyboard resize, landscape overlay chat, and iPhone pseudo-fullscreen', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();

  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  trackExternalRequests(page, externalRequests, 'mobile');

  // Home mobile portrait overflow & touch target check
  await page.goto('/');
  const homeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(homeOverflow).toBe(false);
  const createBtnBox = await page.getByTestId('create-room-btn').boundingBox();
  expect((createBtnBox?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await page.getByTestId('profile-name').fill('Алиса');
  await page.getByTestId('create-room-btn').click();
  await page.waitForURL(/\/r\/[A-Za-z0-9_-]{16,}/);

  await page.getByTestId('load-test-video-btn').click();
  await expect(page.getByTestId('join-playback-btn')).toBeVisible();
  await page.getByTestId('join-playback-btn').click();

  // Portrait 390x844: video above chat, composer fits inside viewport, no horizontal overflow
  await expect(page.getByTestId('chat-panel')).toBeVisible();
  const portraitMetrics = await page.evaluate(() => {
    const video = document.querySelector('[data-testid="video-element"]')?.getBoundingClientRect();
    const chat = document.querySelector('[data-testid="chat-panel"]')?.getBoundingClientRect();
    const input = document.querySelector('[data-testid="chat-input"]')?.getBoundingClientRect();
    const send = document.querySelector('[data-testid="chat-send-btn"]')?.getBoundingClientRect();
    const play = document.querySelector('[data-testid="toggle-play-btn"]')?.getBoundingClientRect();
    const fs = document.querySelector('[data-testid="fullscreen-btn"]')?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      videoTop: video?.top ?? -1,
      videoBottom: video?.bottom ?? -1,
      chatTop: chat?.top ?? -1,
      inputBottom: input?.bottom ?? -1,
      inputHeight: input?.height ?? 0,
      sendHeight: send?.height ?? 0,
      playHeight: play?.height ?? 0,
      fsHeight: fs?.height ?? 0,
    };
  });
  expect(portraitMetrics.overflow).toBe(false);
  expect(portraitMetrics.videoTop).toBeGreaterThanOrEqual(0);
  expect(portraitMetrics.chatTop).toBeGreaterThanOrEqual(portraitMetrics.videoBottom - 1);
  expect(portraitMetrics.inputBottom).toBeLessThanOrEqual(844);
  expect(portraitMetrics.inputHeight).toBeGreaterThanOrEqual(44);
  expect(portraitMetrics.sendHeight).toBeGreaterThanOrEqual(44);
  expect(portraitMetrics.playHeight).toBeGreaterThanOrEqual(44);
  expect(portraitMetrics.fsHeight).toBeGreaterThanOrEqual(44);

  // Simulate iOS keyboard opening (shrink height to 520px)
  await page.setViewportSize({ width: 390, height: 520 });
  await page.waitForTimeout(150);
  const keyboardMetrics = await page.evaluate(() => {
    const video = document.querySelector('[data-testid="video-element"]')?.getBoundingClientRect();
    const input = document.querySelector('[data-testid="chat-input"]')?.getBoundingClientRect();
    return {
      videoTop: video?.top ?? -1,
      videoBottom: video?.bottom ?? -1,
      inputTop: input?.top ?? -1,
      inputBottom: input?.bottom ?? -1,
    };
  });
  expect(keyboardMetrics.videoTop).toBeGreaterThanOrEqual(0);
  expect(keyboardMetrics.inputTop).toBeGreaterThanOrEqual(keyboardMetrics.videoBottom - 1);
  expect(keyboardMetrics.inputBottom).toBeLessThanOrEqual(520);

  // Simulate phone landscape (844x390): video full-bleed, chat overlay toggle
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(150);
  const toggleOverlayBtn = page.getByTestId('landscape-chat-toggle-btn');
  await expect(toggleOverlayBtn).toBeVisible();

  // Closed overlay stays outside right viewport edge
  await expect
    .poll(async () => (await page.getByTestId('chat-panel').boundingBox())?.x ?? 0)
    .toBeGreaterThanOrEqual(840);

  await toggleOverlayBtn.click();
  await expect(page.getByTestId('landscape-chat-close-btn')).toBeVisible();
  await expect
    .poll(async () => (await page.getByTestId('chat-panel').boundingBox())?.x ?? 999)
    .toBeLessThan(844);

  await page.getByTestId('chat-input').fill('Привет из горизонтали!');
  await page.getByTestId('chat-send-btn').click();
  await expect(page.getByTestId('chat-msg').filter({ hasText: 'Привет из горизонтали!' })).toHaveCount(1);

  await page.getByTestId('landscape-chat-close-btn').click();
  await expect
    .poll(async () => (await page.getByTestId('chat-panel').boundingBox())?.x ?? 0)
    .toBeGreaterThanOrEqual(840);

  // Simulate iPhone Safari (fullscreenEnabled = false, webkitFullscreenEnabled = false) pseudo-fullscreen with player + chat
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    Object.defineProperty(document, 'fullscreenEnabled', {
      value: false,
      configurable: true,
    });
    Object.defineProperty(document, 'webkitFullscreenEnabled', {
      value: false,
      configurable: true,
    });
  });

  await page.getByTestId('fullscreen-btn').click();
  const fsState = await page.evaluate(() => {
    const shell = document.querySelector('[data-testid="theater-shell"]');
    const video = document.querySelector('[data-testid="video-element"]');
    const chat = document.querySelector('[data-testid="chat-panel"]');
    const style = shell ? getComputedStyle(shell) : null;
    return {
      isNative: Boolean(document.fullscreenElement),
      position: style?.position,
      hasVideo: Boolean(shell && video && shell.contains(video)),
      hasChat: Boolean(shell && chat && shell.contains(chat)),
    };
  });
  expect(fsState.isNative).toBe(false);
  expect(fsState.position).toBe('fixed');
  expect(fsState.hasVideo).toBe(true);
  expect(fsState.hasChat).toBe(true);

  await page.keyboard.press('Escape');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const shell = document.querySelector('[data-testid="theater-shell"]');
        return shell ? getComputedStyle(shell).position : '';
      }),
    )
    .not.toBe('fixed');

  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
  await ctx.close();
});

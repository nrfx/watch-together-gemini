import { expect, test, type Page } from '@playwright/test';

// Minimal valid 1x1 transparent PNG (67 bytes).
const VALID_PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const FAKE_SVG_AS_PNG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');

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

test('Stage 3 chat: history, typing, XSS safety, local Russian emoji, 36 Noto stickers, custom upload, reactions, zero CDN', async ({
  browser,
}) => {
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  const errors: string[] = [];
  const externalRequests: string[] = [];
  pageA.on('pageerror', (err) => errors.push(`A: ${err.message}`));
  pageB.on('pageerror', (err) => errors.push(`B: ${err.message}`));
  trackExternalRequests(pageA, externalRequests, 'A');
  trackExternalRequests(pageB, externalRequests, 'B');

  // Create room as Алиса and join as Боб
  await pageA.goto('/');
  await pageA.getByTestId('profile-name').fill('Алиса');
  await pageA.getByTestId('create-room-btn').click();
  await pageA.waitForURL(/\/r\/[A-Za-z0-9_-]{16,}/);
  const roomUrl = pageA.url();

  await pageB.goto('/');
  await pageB.getByTestId('profile-name').fill('Боб');
  await pageB.getByTestId('profile-name').blur();
  await pageB.goto(roomUrl);
  await expect(pageA.getByTestId('participant-partner')).toBeVisible();
  await expect(pageB.getByTestId('participant-partner')).toBeVisible();
  await expect(pageA.getByTestId('chat-panel')).toBeVisible();
  await expect(pageB.getByTestId('chat-panel')).toBeVisible();

  // Typing indicator
  const xssPayload = 'Привет, Боб! <img src=x onerror="window.__xss=1">';
  await pageA.getByTestId('chat-input').fill(xssPayload);
  await expect(pageB.getByTestId('chat-typing')).toContainText('Алиса печатает…');

  // Send message, verify delivery status and literal XSS escaping
  await pageA.getByTestId('chat-send-btn').click();
  await expect(pageB.getByTestId('chat-typing')).toBeHidden();

  const aliceFirstMsg = pageA.getByTestId('chat-msg').first();
  await expect(aliceFirstMsg).toContainText(xssPayload);
  await expect(aliceFirstMsg).toHaveAttribute('data-msg-status', 'delivered');
  await expect(aliceFirstMsg).toContainText('Доставлено');

  const bobFirstMsg = pageB.getByTestId('chat-msg').first();
  await expect(bobFirstMsg).toContainText(xssPayload);
  expect(await pageA.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  expect(await pageB.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();

  // System messages: load, seek, pause
  await pageA.getByTestId('load-test-video-btn').click();
  await expect(pageA.getByTestId('join-playback-btn')).toBeVisible();
  await expect(pageB.getByTestId('join-playback-btn')).toBeVisible();
  await pageA.getByTestId('join-playback-btn').click();
  await pageB.getByTestId('join-playback-btn').click();

  await pageA.getByTestId('toggle-play-btn').click();
  await pageA.waitForFunction(() => {
    const v = document.querySelector('video');
    return Boolean(v && !v.paused);
  });
  await pageA.getByTestId('seek-forward-btn').click();
  await pageA.waitForTimeout(200);
  await pageA.getByTestId('toggle-play-btn').click();
  await pageA.waitForFunction(() => {
    const v = document.querySelector('video');
    return Boolean(v && v.paused);
  });

  const sysMsgsB = pageB.getByTestId('chat-system-msg');
  await expect(sysMsgsB.filter({ hasText: 'загрузил' })).toHaveCount(1);
  await expect(sysMsgsB.filter({ hasText: 'перемотал' })).toHaveCount(1);
  await expect(sysMsgsB.filter({ hasText: 'паузу' })).toHaveCount(1);

  // SQLite history persists across page reload
  await pageB.reload();
  await expect(pageB.getByTestId('chat-panel')).toBeVisible();
  await expect(pageB.getByTestId('chat-msg').filter({ hasText: xssPayload })).toHaveCount(1);
  await expect(pageB.getByTestId('chat-system-msg').filter({ hasText: 'загрузил' })).toHaveCount(1);
  await expect(pageB.getByTestId('chat-system-msg').filter({ hasText: 'перемотал' })).toHaveCount(1);
  await expect(pageB.getByTestId('chat-system-msg').filter({ hasText: 'паузу' })).toHaveCount(1);

  // Lazy local Russian emoji-picker-element
  await pageA.getByTestId('emoji-picker-btn').click();
  const emojiSearch = pageA.locator('emoji-picker input#search');
  await expect(emojiSearch).toBeVisible();
  await expect(emojiSearch).toHaveAttribute('placeholder', 'Искать');

  const firstEmojiBtn = pageA.locator('emoji-picker .emoji-menu button.emoji').first();
  await expect(firstEmojiBtn).toBeVisible();
  await firstEmojiBtn.click();
  await expect(pageA.getByTestId('chat-input')).not.toHaveValue('');
  const emojiDraft = await pageA.getByTestId('chat-input').inputValue();
  await pageA.getByTestId('chat-send-btn').click();
  await expect(pageB.getByTestId('chat-msg').filter({ hasText: emojiDraft })).toHaveCount(1);

  // Built-in 36 Noto Animated Emoji stickers + CC BY 4.0 attribution
  await pageA.getByTestId('sticker-picker-btn').click();
  await expect(pageA.locator('[data-testid^="builtin-sticker-"]')).toHaveCount(36);
  const attribution = pageA.getByTestId('noto-attribution');
  await expect(attribution).toContainText('Noto Animated Emoji');
  await expect(attribution).toContainText('CC BY 4.0');

  await pageA.getByTestId('builtin-sticker-1f602').click();
  const aliceNotoImg = pageA.locator('[data-testid="chat-msg"] img[src="/stickers/1f602.webp"]');
  const bobNotoImg = pageB.locator('[data-testid="chat-msg"] img[src="/stickers/1f602.webp"]');
  await expect(aliceNotoImg).toBeVisible();
  await expect(bobNotoImg).toBeVisible();
  await expect
    .poll(() => aliceNotoImg.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect
    .poll(() => bobNotoImg.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // Custom sticker upload: fake SVG-as-PNG rejected with 400, valid PNG accepted with 201
  await pageA.getByTestId('sticker-picker-btn').click();
  await pageA.getByTestId('stickers-tab-custom').click();

  const rejectPromise = pageA.waitForResponse(
    (res) => res.url().includes('/stickers') && res.request().method() === 'POST',
  );
  await pageA.getByTestId('custom-sticker-input').setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: FAKE_SVG_AS_PNG,
  });
  expect((await rejectPromise).status()).toBe(400);
  await expect(pageA.getByTestId('custom-sticker-error')).toBeVisible();

  const uploadPromise = pageA.waitForResponse(
    (res) => res.url().includes('/stickers') && res.request().method() === 'POST',
  );
  await pageA.getByTestId('custom-sticker-input').setInputFiles({
    name: 'valid.png',
    mimeType: 'image/png',
    buffer: VALID_PNG_1X1,
  });
  expect((await uploadPromise).status()).toBe(201);

  const aliceCustomBtn = pageA
    .locator('[data-testid="sticker-picker-panel"] button img[src^="/api/stickers/"]')
    .first();
  await expect(aliceCustomBtn).toBeVisible();
  await aliceCustomBtn.click();

  const aliceCustomMsgImg = pageA.locator('[data-testid="chat-msg"] img[src^="/api/stickers/"]');
  const bobCustomMsgImg = pageB.locator('[data-testid="chat-msg"] img[src^="/api/stickers/"]');
  await expect(aliceCustomMsgImg).toBeVisible();
  await expect(bobCustomMsgImg).toBeVisible();
  await expect
    .poll(() => aliceCustomMsgImg.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect
    .poll(() => bobCustomMsgImg.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // Partner opens "Свои" tab and sees the uploaded sticker without reloading
  await pageB.getByTestId('sticker-picker-btn').click();
  await pageB.getByTestId('stickers-tab-custom').click();
  await expect(
    pageB.locator('[data-testid="sticker-picker-panel"] button img[src^="/api/stickers/"]'),
  ).toHaveCount(1);

  // Floating reaction over video on both windows
  await pageA.getByTestId('reaction-btn-🔥').click();
  await expect(pageA.getByTestId('reaction-burst').filter({ hasText: '🔥' })).toBeVisible();
  await expect(pageB.getByTestId('reaction-burst').filter({ hasText: '🔥' })).toBeVisible();

  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);

  await ctxA.close();
  await ctxB.close();
});

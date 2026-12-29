import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const outDir = path.resolve('apps/web/public/icons');
await fs.mkdir(outDir, { recursive: true });

function buildIconSvg({ size, innerScale = 1, rounded = false }) {
  const rx = rounded ? 16 : 0;
  const cx = 32;
  const cy = 32;
  const transform =
    innerScale === 1
      ? ''
      : `transform="translate(${cx} ${cy}) scale(${innerScale}) translate(${-cx} ${-cy})"`;
  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <rect width="64" height="64" rx="${rx}" fill="#0e0d0c" />
  <g ${transform}>
    <rect x="11" y="16" width="32" height="24" rx="6" fill="none" stroke="#e59a4a" stroke-opacity="0.45" stroke-width="3" />
    <rect x="21" y="24" width="32" height="24" rx="6" fill="#171513" stroke="#e59a4a" stroke-width="3" />
    <path d="M33.5 31.2c0-.8.9-1.3 1.6-.9l7.6 4.8c.7.4.7 1.4 0 1.8l-7.6 4.8c-.7.4-1.6-.1-1.6-.9v-9.6Z" fill="#e59a4a" />
  </g>
</svg>`.trim();
}

const specs = [
  { file: 'icon-192.png', size: 192, innerScale: 0.96, rounded: true },
  { file: 'icon-512.png', size: 512, innerScale: 0.96, rounded: true },
  { file: 'icon-maskable-512.png', size: 512, innerScale: 0.7, rounded: false },
  { file: 'apple-touch-icon.png', size: 180, innerScale: 0.88, rounded: false },
];

const systemChrome = '/usr/bin/google-chrome';
let executablePath;
try {
  await fs.access(systemChrome);
  executablePath = systemChrome;
} catch {
  executablePath = undefined;
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  for (const spec of specs) {
    const page = await browser.newPage({
      viewport: { width: spec.size, height: spec.size },
      deviceScaleFactor: 1,
    });
    const svg = buildIconSvg(spec);
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;padding:0;width:${spec.size}px;height:${spec.size}px;overflow:hidden;background:#0e0d0c;}</style></head><body>${svg}</body></html>`,
    );
    const outPath = path.join(outDir, spec.file);
    await page.screenshot({
      path: outPath,
      omitBackground: spec.rounded,
    });
    await page.close();

    const buf = await fs.readFile(outPath);
    const isPng =
      buf.length > 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (!isPng || width !== spec.size || height !== spec.size) {
      throw new Error(`Invalid PNG generated for ${spec.file}: ${width}x${height}`);
    }
    console.log(`Generated ${spec.file}: ${width}x${height} (${buf.length} bytes)`);
  }
} finally {
  await browser.close();
}

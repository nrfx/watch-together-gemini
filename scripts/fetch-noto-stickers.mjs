import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../apps/web/public/stickers');

const CODEPOINTS = [
  '1f602',
  '1f923',
  '1f60d',
  '1f970',
  '1f618',
  '1f60a',
  '1f60e',
  '1f929',
  '1f97a',
  '1f979',
  '1f62d',
  '1f622',
  '1f631',
  '1f92f',
  '1f632',
  '1f914',
  '1f644',
  '1f612',
  '1f621',
  '1f92c',
  '1f634',
  '1f971',
  '1f605',
  '1f643',
  '1f973',
  '1f389',
  '2764_fe0f',
  '1f496',
  '1f494',
  '1f525',
  '1f44d',
  '1f44f',
  '1f64c',
  '1f37f',
  '1f47b',
  '1f4af',
];

function isValidWebp(buf) {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

await fs.mkdir(OUT_DIR, { recursive: true });

let totalBytes = 0;
let downloaded = 0;

for (const cp of CODEPOINTS) {
  const dest = path.join(OUT_DIR, `${cp}.webp`);
  try {
    const existing = await fs.readFile(dest);
    if (isValidWebp(existing)) {
      totalBytes += existing.length;
      continue;
    }
  } catch {
    // File does not exist yet.
  }

  const url = `https://fonts.gstatic.com/s/e/notoemoji/latest/${cp}/512.webp`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${cp} from ${url}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (!isValidWebp(buf)) {
    throw new Error(`Invalid WebP magic bytes for ${cp}`);
  }
  await fs.writeFile(dest, buf);
  totalBytes += buf.length;
  downloaded += 1;
}

console.log(
  `Noto stickers ready: ${CODEPOINTS.length} files (${downloaded} downloaded), ${(totalBytes / (1024 * 1024)).toFixed(2)} MB total in ${OUT_DIR}`,
);

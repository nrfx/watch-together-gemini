import { fileTypeFromBuffer } from 'file-type';

export const MAX_STICKER_BYTES = 512 * 1024;

export type StickerValidationResult =
  | {
      ok: true;
      mimeType: 'image/png' | 'image/webp';
      ext: 'png' | 'webp';
    }
  | {
      ok: false;
      status: 400 | 413;
      error: string;
    };

export async function validateStickerBuffer(
  buffer: Buffer,
): Promise<StickerValidationResult> {
  if (buffer.length === 0) {
    return { ok: false, status: 400, error: 'Файл пуст.' };
  }

  if (buffer.length > MAX_STICKER_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Размер стикера не должен превышать 512 КБ.',
    };
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || (detected.mime !== 'image/png' && detected.mime !== 'image/webp')) {
    return {
      ok: false,
      status: 400,
      error: 'Разрешены только изображения PNG или WebP (проверка по содержимому файла).',
    };
  }

  return {
    ok: true,
    mimeType: detected.mime,
    ext: detected.mime === 'image/png' ? 'png' : 'webp',
  };
}

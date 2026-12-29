import type { SyncCommand, VideoSourceKind } from '@watch-together/shared';

export function formatPlaybackTime(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hours = Math.floor(safe / 3_600);
  const minutes = Math.floor((safe % 3_600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function sourceKindLabel(kind: VideoSourceKind): string {
  switch (kind) {
    case 'youtube':
      return 'YouTube';
    case 'vk':
      return 'VK Видео';
    case 'rutube':
      return 'Rutube';
    case 'hls':
      return 'HLS';
    case 'html5':
      return 'Видео';
    case 'external':
      return 'Внешний сайт';
  }
}

export function formatSystemCommandMessage(
  actorName: string,
  command: SyncCommand,
  resultingPositionSec: number,
): string | null {
  switch (command.type) {
    case 'pause':
      return `${actorName} поставил(а) паузу на ${formatPlaybackTime(resultingPositionSec)}`;
    case 'seek':
      return `${actorName} перемотал(а) к ${formatPlaybackTime(resultingPositionSec)}`;
    case 'load':
      return `${actorName} загрузил(а) видео (${sourceKindLabel(command.source.kind)})`;
    default:
      return null;
  }
}

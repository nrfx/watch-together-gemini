<script lang="ts">
  import { Play, Clock, AlertTriangle, ExternalLink, ShieldAlert, X } from '@lucide/svelte';
  import type { Participant, VideoSourceKind } from '@watch-together/shared';
  import type { ActiveReaction } from '../lib/chat/chatManager';
  import ReactionOverlay from '../lib/chat/ReactionOverlay.svelte';
  import type { PlayerError } from '../lib/players/types';

  type Props = {
    videoEl: HTMLVideoElement | null;
    embedEl: HTMLDivElement | null;
    sourceKind: VideoSourceKind | null;
    sourceUrl: string | null;
    hasSource: boolean;
    joinedPlayback: boolean;
    autoplayBlocked: boolean;
    playerUnresponsive?: boolean;
    waitingParticipants: Participant[];
    reactions?: ActiveReaction[];
    error: PlayerError | null;
    onJoinPlayback: () => void;
    onRetryPlay: () => void;
    onContinueWithoutWaiting: () => void;
    onDismissUnresponsiveHint?: () => void;
  };

  let {
    videoEl = $bindable(),
    embedEl = $bindable(),
    sourceKind,
    sourceUrl,
    hasSource,
    joinedPlayback,
    autoplayBlocked,
    playerUnresponsive = false,
    waitingParticipants,
    reactions = [],
    error,
    onJoinPlayback,
    onRetryPlay,
    onContinueWithoutWaiting,
    onDismissUnresponsiveHint,
  }: Props = $props();

  let isEmbed = $derived(
    sourceKind === 'youtube' || sourceKind === 'vk' || sourceKind === 'rutube',
  );
  let isExternal = $derived(sourceKind === 'external');
  let safeExternalUrl = $derived(
    sourceUrl && (sourceUrl.startsWith('https://') || sourceUrl.startsWith('http://'))
      ? sourceUrl
      : null,
  );

  function formatWaitingReason(p: Participant): string {
    if (p.waitingReasons.ad) return 'реклама';
    if (p.waitingReasons.buffering) return 'буферизация';
    if (p.waitingReasons.manual) return 'просит подождать';
    return 'не готов';
  }
</script>

<div class="flex flex-col gap-3 md:flex-row md:items-start">
  <div class="relative aspect-video w-full min-w-0 flex-1 overflow-hidden rounded-2xl border border-border bg-black">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      bind:this={videoEl}
      playsinline
      controls={joinedPlayback && hasSource && !isEmbed && !isExternal}
      data-testid="video-element"
      class="h-full w-full bg-black object-contain {isEmbed || isExternal ? 'hidden' : ''}"
    ></video>

    <div
      bind:this={embedEl}
      data-testid="embed-container"
      class="h-full w-full bg-black {isEmbed ? '' : 'hidden'}"
    ></div>

    {#if !hasSource}
      <div class="absolute inset-0 flex flex-col items-center justify-center bg-surface/95 p-6 text-center">
        <p class="text-base font-medium text-ink">Видео ещё не выбрано</p>
        <p class="mt-1 text-sm text-muted">
          Вставьте ссылку на YouTube, VK Видео, Rutube, .mp4/.webm/.m3u8 или код &lt;iframe&gt; выше — либо нажмите «Тестовое видео».
        </p>
      </div>
    {:else if isExternal}
      <div
        data-testid="external-notice"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface/95 p-6 text-center"
      >
        <p class="text-base font-medium text-ink">Внешний сайт без автосинхронизации</p>
        <p class="max-w-md text-sm text-muted">
          Автоматическое управление этим плеером невозможно. Полноценный ручной режим (общий отсчёт 3-2-1, таймер и сигналы) появится на этапе 5.
        </p>
        {#if safeExternalUrl}
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-medium text-bg transition-colors hover:bg-accent-hover"
          >
            <ExternalLink size={16} />
            Открыть в новой вкладке
          </a>
        {/if}
      </div>
    {:else if !joinedPlayback}
      <div class="absolute inset-0 flex flex-col items-center justify-center bg-black/75 p-6 text-center">
        <button
          type="button"
          onclick={onJoinPlayback}
          data-testid="join-playback-btn"
          class="flex min-h-14 items-center gap-3 rounded-2xl bg-accent px-7 text-base font-semibold text-bg transition-colors hover:bg-accent-hover"
        >
          <Play size={22} />
          Присоединиться к просмотру
        </button>
        <p class="mt-3 max-w-sm text-sm text-muted">
          Нажмите один раз, чтобы браузер разрешил синхронный запуск видео со звуком.
        </p>
      </div>
    {:else if autoplayBlocked && !isEmbed}
      <div class="absolute inset-0 flex flex-col items-center justify-center bg-black/75 p-6 text-center">
        <button
          type="button"
          onclick={onRetryPlay}
          data-testid="retry-play-btn"
          class="flex min-h-14 items-center gap-3 rounded-2xl bg-accent px-7 text-base font-semibold text-bg transition-colors hover:bg-accent-hover"
        >
          <Play size={22} />
          Воспроизвести
        </button>
        <p class="mt-3 max-w-sm text-sm text-muted">
          Браузер заблокировал автозапуск. Нажмите кнопку, чтобы синхронизироваться.
        </p>
      </div>
    {/if}

    {#if waitingParticipants.length > 0 && hasSource && !isExternal}
      <div
        data-testid="waiting-banner"
        class="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/50 bg-bg/92 px-4 py-3 text-sm"
      >
        <div class="flex items-center gap-2 text-ink">
          <Clock size={16} class="shrink-0 text-accent" />
          <span>
            <strong>Ждём партнёра:</strong>
            {waitingParticipants.map((p) => `${p.avatar} ${p.name} (${formatWaitingReason(p)})`).join(', ')}
          </span>
        </div>
        <button
          type="button"
          onclick={onContinueWithoutWaiting}
          data-testid="continue-without-waiting-btn"
          class="min-h-11 rounded-lg border border-border bg-surface-2 px-3 text-sm font-medium text-ink transition-colors hover:border-accent"
        >
          Продолжить без ожидания
        </button>
      </div>
    {/if}

    {#if error}
      <div
        role="alert"
        data-testid="player-error"
        class="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl border border-danger/60 bg-bg/95 px-4 py-3 text-sm text-danger"
      >
        <AlertTriangle size={16} class="shrink-0" />
        <span>{error.message}</span>
      </div>
    {/if}

    <ReactionOverlay {reactions} />
  </div>

  {#if hasSource && !isExternal && joinedPlayback && autoplayBlocked && isEmbed}
    <aside
      data-testid="embed-autoplay-hint"
      class="flex w-full flex-col gap-3 rounded-2xl border border-accent/50 bg-surface p-4 text-sm text-ink md:w-72 md:shrink-0"
    >
      <div class="flex items-center gap-2 font-medium text-accent">
        <Play size={16} class="shrink-0" />
        <span>Нажмите Play внутри плеера</span>
      </div>
      <p class="text-xs leading-relaxed text-muted">
        Браузер не разрешил автоматический запуск встроенного плеера. Нажмите кнопку воспроизведения прямо в окне видео — после старта мы автоматически синхронизируем позицию.
      </p>
      <p class="text-xs leading-relaxed text-muted">
        Если после нажатия Play синхронизация не срабатывает, попробуйте отключить блокировщик рекламы.
      </p>
      <button
        type="button"
        onclick={onRetryPlay}
        data-testid="retry-play-btn"
        class="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-bg transition-colors hover:bg-accent-hover"
      >
        <Play size={16} />
        Повторить запуск
      </button>
    </aside>
  {/if}
</div>

{#if hasSource && !isExternal && playerUnresponsive}
  <div
    role="status"
    data-testid="adblock-hint"
    class="flex items-start justify-between gap-3 rounded-2xl border border-accent/60 bg-surface px-4 py-3 text-sm text-ink"
  >
    <div class="flex items-start gap-2.5">
      <ShieldAlert size={18} class="mt-0.5 shrink-0 text-accent" />
      <div class="space-y-1">
        <p class="font-medium text-accent">Плеер не реагирует на команды синхронизации</p>
        <p class="text-xs leading-relaxed text-muted">
          Обычно это вызывает блокировщик рекламы (AdBlock, uBlock Origin и др.) или расширения браузера. Попробуйте отключить блокировщик для этого сайта и для сайта плеера (например, rutube.ru) или открыть комнату в режиме инкогнито.
        </p>
      </div>
    </div>
    {#if onDismissUnresponsiveHint}
      <button
        type="button"
        onclick={onDismissUnresponsiveHint}
        aria-label="Скрыть подсказку"
        data-testid="dismiss-adblock-hint-btn"
        class="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-muted transition-colors hover:border-accent hover:text-ink"
      >
        <X size={16} />
      </button>
    {/if}
  </div>
{/if}

<script lang="ts">
  import {
    AlertTriangle,
    Clock,
    ExternalLink,
    Film,
    Play,
    ShieldAlert,
    X,
  } from '@lucide/svelte';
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
    fillContainer?: boolean;
    error: PlayerError | null;
    onJoinPlayback: () => void;
    onRetryPlay: () => void;
    onContinueWithoutWaiting: () => void;
    onQuickTestVideo?: () => void;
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
    fillContainer = false,
    error,
    onJoinPlayback,
    onRetryPlay,
    onContinueWithoutWaiting,
    onQuickTestVideo,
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

<div class={fillContainer ? 'flex h-full w-full flex-col' : 'flex flex-col gap-3 md:flex-row md:items-start'}>
  <div
    class={fillContainer
      ? 'relative min-h-0 w-full flex-1 overflow-hidden bg-black'
      : 'relative aspect-video w-full min-w-0 flex-1 overflow-hidden bg-black lg:rounded-2xl lg:border lg:border-border'}
  >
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
      <div class="cinema-ambient absolute inset-0 flex flex-col items-center justify-center bg-surface p-5 text-center sm:p-6">
        <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface-2 text-accent">
          <Film size={22} />
        </div>
        <p class="text-[15px] font-medium text-ink">Выберите видео для просмотра</p>
        <p class="mt-1.5 max-w-[44ch] text-[13px] leading-relaxed text-muted">
          Вставьте ссылку на YouTube, VK Видео, Rutube, файл .mp4/.webm/.m3u8 или код iframe в поле сверху.
        </p>
        {#if onQuickTestVideo}
          <button
            type="button"
            onclick={onQuickTestVideo}
            class="mt-4 flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface-2 px-4 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent"
          >
            <Play size={15} class="text-accent" />
            Включить тестовое видео
          </button>
        {/if}
      </div>
    {:else if isExternal}
      <div
        data-testid="external-notice"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface p-6 text-center"
      >
        <p class="text-[15px] font-medium text-ink">Внешний сайт без автосинхронизации</p>
        <p class="max-w-md text-[13px] leading-relaxed text-muted">
          Автоматическое управление этим плеером невозможно. Полноценный ручной режим с общим отсчётом и сигналами появится на этапе 5.
        </p>
        {#if safeExternalUrl}
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[13px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover"
          >
            <ExternalLink size={16} />
            Открыть в новой вкладке
          </a>
        {/if}
      </div>
    {:else if !joinedPlayback}
      <div class="absolute inset-0 flex flex-col items-center justify-center bg-bg/80 p-6 text-center backdrop-blur-[2px]">
        <button
          type="button"
          onclick={onJoinPlayback}
          data-testid="join-playback-btn"
          class="flex min-h-14 items-center gap-3 rounded-2xl bg-accent px-7 text-[15px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover"
        >
          <Play size={20} />
          Присоединиться к просмотру
        </button>
        <p class="mt-3 max-w-sm text-[13px] leading-relaxed text-muted">
          Нажмите один раз, чтобы браузер разрешил синхронный запуск видео со звуком.
        </p>
      </div>
    {:else if autoplayBlocked && !isEmbed}
      <div class="absolute inset-0 flex flex-col items-center justify-center bg-bg/80 p-6 text-center backdrop-blur-[2px]">
        <button
          type="button"
          onclick={onRetryPlay}
          data-testid="retry-play-btn"
          class="flex min-h-14 items-center gap-3 rounded-2xl bg-accent px-7 text-[15px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover"
        >
          <Play size={20} />
          Воспроизвести
        </button>
        <p class="mt-3 max-w-sm text-[13px] leading-relaxed text-muted">
          Браузер заблокировал автозапуск. Нажмите кнопку, чтобы синхронизироваться.
        </p>
      </div>
    {/if}

    {#if waitingParticipants.length > 0 && hasSource && !isExternal}
      <div
        data-testid="waiting-banner"
        class="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent/50 bg-bg/92 px-3.5 py-2.5 text-[13px]"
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
          class="min-h-11 rounded-lg border border-border bg-surface-2 px-3 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent"
        >
          Продолжить без ожидания
        </button>
      </div>
    {/if}

    {#if error}
      <div
        role="alert"
        data-testid="player-error"
        class="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl border border-danger/60 bg-bg/95 px-4 py-3 text-[13px] text-danger"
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
      class="flex w-full flex-col gap-3 rounded-2xl border border-accent/50 bg-surface p-4 text-[13px] text-ink md:w-72 md:shrink-0"
    >
      <div class="flex items-center gap-2 font-medium text-accent">
        <Play size={16} class="shrink-0" />
        <span>Нажмите Play внутри плеера</span>
      </div>
      <p class="leading-relaxed text-muted">
        Браузер не разрешил автоматический запуск встроенного плеера. Нажмите кнопку воспроизведения в окне видео, после старта позиция синхронизируется автоматически.
      </p>
      <p class="leading-relaxed text-muted">
        Если после нажатия Play синхронизация не срабатывает, попробуйте отключить блокировщик рекламы.
      </p>
      <button
        type="button"
        onclick={onRetryPlay}
        data-testid="retry-play-btn"
        class="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover"
      >
        <Play size={16} />
        Повторить запуск
      </button>
    </aside>
  {/if}
</div>

{#if !fillContainer && hasSource && !isExternal && playerUnresponsive}
  <div
    role="status"
    data-testid="adblock-hint"
    class="flex items-start justify-between gap-3 rounded-2xl border border-accent/50 bg-surface px-4 py-3 text-[13px] text-ink"
  >
    <div class="flex items-start gap-2.5">
      <ShieldAlert size={18} class="mt-0.5 shrink-0 text-accent" />
      <div class="space-y-1">
        <p class="font-medium text-accent">Плеер не реагирует на команды синхронизации</p>
        <p class="leading-relaxed text-muted">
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
        class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-2 text-muted transition-colors duration-150 hover:border-accent hover:text-ink"
      >
        <X size={16} />
      </button>
    {/if}
  </div>
{/if}

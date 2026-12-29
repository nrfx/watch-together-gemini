<script lang="ts">
  import { Upload } from '@lucide/svelte';
  import type { CustomSticker } from '@watch-together/shared';
  import { BUILTIN_STICKERS, NOTO_ATTRIBUTION } from './stickers';

  const MAX_STICKER_BYTES = 512 * 1024;

  type Props = {
    customStickers: CustomSticker[];
    uploading?: boolean;
    uploadError?: string;
    onSelectSticker: (url: string, label: string) => void;
    onUploadSticker: (file: File) => void;
    onRefreshCustom?: () => void;
  };

  let {
    customStickers,
    uploading = false,
    uploadError = '',
    onSelectSticker,
    onUploadSticker,
    onRefreshCustom,
  }: Props = $props();

  let activeTab = $state<'builtin' | 'custom'>('builtin');
  let localError = $state('');
  let fileInput = $state<HTMLInputElement | null>(null);

  function handleFileChange(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    localError = '';
    if (file.size > MAX_STICKER_BYTES) {
      localError = 'Размер стикера не должен превышать 512 КБ.';
      return;
    }
    onUploadSticker(file);
  }
</script>

<div
  data-testid="sticker-picker-panel"
  class="flex flex-col gap-2 rounded-xl border border-border bg-surface-2 p-2.5"
>
  <div class="flex items-center gap-1.5" role="tablist" aria-label="Разделы стикеров">
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === 'builtin'}
      data-testid="stickers-tab-builtin"
      onclick={() => {
        activeTab = 'builtin';
      }}
      class="min-h-11 flex-1 rounded-lg px-2 text-[13px] font-medium transition-colors duration-150 {activeTab === 'builtin'
        ? 'bg-accent text-bg'
        : 'bg-surface text-muted hover:text-ink'}"
    >
      Анимированные ({BUILTIN_STICKERS.length})
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === 'custom'}
      data-testid="stickers-tab-custom"
      onclick={() => {
        activeTab = 'custom';
        onRefreshCustom?.();
      }}
      class="min-h-11 flex-1 rounded-lg px-2 text-[13px] font-medium transition-colors duration-150 {activeTab === 'custom'
        ? 'bg-accent text-bg'
        : 'bg-surface text-muted hover:text-ink'}"
    >
      Свои ({customStickers.length})
    </button>
  </div>

  {#if activeTab === 'builtin'}
    <div class="cinema-scroll grid max-h-52 grid-cols-4 gap-1.5 overflow-y-auto pr-1">
      {#each BUILTIN_STICKERS as sticker (sticker.id)}
        <button
          type="button"
          onclick={() => onSelectSticker(sticker.url, sticker.label)}
          title={sticker.label}
          aria-label={`Отправить стикер: ${sticker.label}`}
          data-testid={`builtin-sticker-${sticker.id}`}
          class="flex aspect-square items-center justify-center rounded-lg bg-surface p-1.5 transition-colors hover:bg-bg"
        >
          <img
            src={sticker.url}
            alt={sticker.label}
            loading="lazy"
            decoding="async"
            class="h-12 w-12 object-contain"
          />
        </button>
      {/each}
    </div>
  {:else}
    <div class="flex flex-col gap-2">
      <input
        bind:this={fileInput}
        type="file"
        accept=".png,.webp,image/png,image/webp"
        data-testid="custom-sticker-input"
        onchange={handleFileChange}
        class="hidden"
      />
      <button
        type="button"
        disabled={uploading}
        onclick={() => fileInput?.click()}
        data-testid="custom-sticker-upload-btn"
        class="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-accent disabled:opacity-50"
      >
        <Upload size={14} />
        {uploading ? 'Загружаем…' : 'Загрузить PNG или WebP (до 512 КБ)'}
      </button>

      {#if localError || uploadError}
        <p role="alert" data-testid="custom-sticker-error" class="text-xs text-danger">
          {localError || uploadError}
        </p>
      {/if}

      {#if customStickers.length === 0}
        <p class="py-6 text-center text-xs text-muted">
          Своих стикеров пока нет. Загрузите PNG или WebP — он станет доступен обоим участникам.
        </p>
      {:else}
        <div class="grid max-h-44 grid-cols-4 gap-1.5 overflow-y-auto pr-1">
          {#each customStickers as sticker (sticker.id)}
            <button
              type="button"
              onclick={() => onSelectSticker(sticker.url, sticker.label)}
              title={sticker.label}
              aria-label={`Отправить стикер: ${sticker.label}`}
              data-testid={`custom-sticker-${sticker.id}`}
              class="flex aspect-square items-center justify-center rounded-lg bg-surface p-1.5 transition-colors hover:bg-bg"
            >
              <img
                src={sticker.url}
                alt={sticker.label}
                loading="lazy"
                decoding="async"
                class="h-12 w-12 object-contain"
              />
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <p class="border-t border-border/70 pt-1.5 text-[11px] leading-snug text-muted" data-testid="noto-attribution">
    Стикеры: {NOTO_ATTRIBUTION.title}
    (<a
      href={NOTO_ATTRIBUTION.licenseUrl}
      target="_blank"
      rel="noopener noreferrer"
      class="text-accent underline-offset-2 hover:underline"
    >{NOTO_ATTRIBUTION.license}</a>)
  </p>
</div>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';

  type Props = {
    onSelect: (emoji: string) => void;
  };

  let { onSelect }: Props = $props();

  let mountEl = $state<HTMLDivElement | null>(null);
  let loading = $state(true);
  let errorText = $state('');
  let pickerEl: HTMLElement | null = null;
  let destroyed = false;

  const handleEmojiClick = (event: Event) => {
    const custom = event as CustomEvent<{ unicode?: string }>;
    const emoji = custom.detail?.unicode;
    if (emoji) {
      onSelect(emoji);
    }
  };

  onMount(async () => {
    try {
      const [{ Picker }, ruI18nMod, dataUrlMod] = await Promise.all([
        import('emoji-picker-element'),
        import('emoji-picker-element/i18n/ru_RU'),
        import('emoji-picker-element-data/ru/cldr/data.json?url'),
      ]);
      if (destroyed || !mountEl) return;

      const picker = new Picker({
        locale: 'ru',
        i18n: ruI18nMod.default,
        dataSource: dataUrlMod.default,
      });
      picker.classList.add('wt-emoji-picker');
      picker.addEventListener('emoji-click', handleEmojiClick);
      pickerEl = picker;
      mountEl.appendChild(picker);
      loading = false;
    } catch {
      if (destroyed) return;
      loading = false;
      errorText =
        'Не удалось открыть палитру эмодзи. Возможно, браузер ограничивает локальное хранилище (IndexedDB).';
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (pickerEl) {
      pickerEl.removeEventListener('emoji-click', handleEmojiClick);
      pickerEl.remove();
      pickerEl = null;
    }
  });
</script>

<div
  data-testid="emoji-picker-panel"
  class="overflow-hidden rounded-xl border border-border bg-surface-2"
>
  {#if loading}
    <div class="flex h-64 items-center justify-center text-sm text-muted">
      Загрузка эмодзи…
    </div>
  {:else if errorText}
    <div role="alert" class="flex h-40 items-center justify-center p-4 text-center text-sm text-danger">
      {errorText}
    </div>
  {/if}
  <div bind:this={mountEl} class={loading || errorText ? 'hidden' : 'w-full'}></div>
</div>

<style>
  :global(emoji-picker.wt-emoji-picker) {
    width: 100%;
    height: 280px;
    --background: #211e1b;
    --border-color: #2e2a25;
    --border-size: 0px;
    --button-active-background: #2e2a25;
    --button-hover-background: #2e2a25;
    --category-font-color: #a39b90;
    --category-font-size: 0.75rem;
    --indicator-color: #e59a4a;
    --input-border-color: #2e2a25;
    --input-font-color: #f5f0e8;
    --input-placeholder-color: #a39b90;
    --input-border-radius: 0.5rem;
    --outline-color: #e59a4a;
    --num-columns: 7;
    --emoji-size: 1.35rem;
  }
</style>

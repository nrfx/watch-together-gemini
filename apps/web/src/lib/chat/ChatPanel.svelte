<script lang="ts">
  import { tick } from 'svelte';
  import { PanelRightClose, RotateCcw, Send, Smile, Sticker } from '@lucide/svelte';
  import {
    REACTION_EMOJIS,
    type CustomSticker,
    type ReactionEmoji,
  } from '@watch-together/shared';
  import type { ChatMessageItem, TypingUser } from './chatManager';
  import EmojiPicker from './EmojiPicker.svelte';
  import StickerPicker from './StickerPicker.svelte';

  type Props = {
    messages: ChatMessageItem[];
    selfId: string;
    hasMore: boolean;
    loadingHistory: boolean;
    typingUsers: TypingUser[];
    customStickers: CustomSticker[];
    uploadingSticker?: boolean;
    stickerUploadError?: string;
    onSendText: (text: string) => boolean;
    onSendSticker: (url: string, label: string) => boolean;
    onRetryMessage: (clientMsgId: string) => void;
    onLoadOlder: () => void;
    onInputTyping: (value: string) => void;
    onSendReaction: (emoji: ReactionEmoji) => void;
    onUploadSticker: (file: File) => void;
    onRefreshCustomStickers?: () => void;
    onCollapseDesktop?: () => void;
  };

  let {
    messages,
    selfId,
    hasMore,
    loadingHistory,
    typingUsers,
    customStickers,
    uploadingSticker = false,
    stickerUploadError = '',
    onSendText,
    onSendSticker,
    onRetryMessage,
    onLoadOlder,
    onInputTyping,
    onSendReaction,
    onUploadSticker,
    onRefreshCustomStickers,
    onCollapseDesktop,
  }: Props = $props();

  let draft = $state('');
  let activePopover = $state<'none' | 'emoji' | 'sticker'>('none');
  let listEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let lastCount = 0;

  function formatClockTime(tsMs: number): string {
    const d = new Date(tsMs);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function formatTypingLabel(users: TypingUser[]): string {
    if (users.length === 0) return '';
    if (users.length === 1) return `${users[0].name} печатает…`;
    if (users.length === 2) return `${users[0].name} и ${users[1].name} печатают…`;
    return 'Участники печатают…';
  }

  function statusLabel(status: ChatMessageItem['status']): string {
    switch (status) {
      case 'sending':
        return 'Отправляется…';
      case 'delivered':
        return 'Доставлено';
      case 'failed':
        return 'Не отправлено';
    }
  }

  function scrollToBottom(): void {
    if (!listEl) return;
    listEl.scrollTop = listEl.scrollHeight;
  }

  $effect(() => {
    const count = messages.length;
    if (count > lastCount && listEl) {
      const distanceToBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight;
      const latest = messages[count - 1];
      const shouldStick = lastCount === 0 || distanceToBottom < 140 || latest?.senderId === selfId;
      if (shouldStick) {
        void tick().then(() => scrollToBottom());
      }
    }
    lastCount = count;
  });

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    if (onSendText(text)) {
      draft = '';
      activePopover = 'none';
    }
  }

  function handleSelectEmoji(emoji: string): void {
    const next = `${draft}${emoji}`.slice(0, 1000);
    draft = next;
    onInputTyping(next);
    inputEl?.focus();
  }

  function handleSelectSticker(url: string, label: string): void {
    if (onSendSticker(url, label)) {
      activePopover = 'none';
    }
  }
</script>

<aside
  data-testid="chat-panel"
  aria-label="Чат комнаты"
  class="flex h-[460px] flex-col overflow-hidden rounded-2xl border border-border bg-surface lg:h-[calc(100dvh-10.5rem)] lg:min-h-[460px] lg:max-h-[720px]"
>
  <div class="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
    <h2 class="text-sm font-medium text-ink">Чат</h2>
    {#if onCollapseDesktop}
      <button
        type="button"
        onclick={onCollapseDesktop}
        aria-label="Скрыть чат"
        data-testid="chat-collapse-btn"
        class="hidden min-h-9 min-w-9 items-center justify-center rounded-lg border border-border bg-surface-2 text-muted transition-colors hover:border-accent hover:text-ink lg:flex"
      >
        <PanelRightClose size={16} />
      </button>
    {/if}
  </div>

  <div
    bind:this={listEl}
    data-testid="chat-messages"
    class="flex flex-1 flex-col gap-2 overflow-y-auto px-3 py-3"
  >
    {#if hasMore}
      <button
        type="button"
        disabled={loadingHistory}
        onclick={onLoadOlder}
        data-testid="chat-load-more-btn"
        class="mx-auto mb-1 min-h-9 rounded-lg border border-border bg-surface-2 px-3 text-xs text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-50"
      >
        {loadingHistory ? 'Загружаем…' : 'Загрузить ранние сообщения'}
      </button>
    {/if}

    {#if messages.length === 0 && !loadingHistory}
      <p class="my-auto px-4 text-center text-xs leading-relaxed text-muted">
        Здесь пока тихо. Напишите сообщение, отправьте стикер или нажмите реакцию ниже.
      </p>
    {/if}

    {#each messages as msg (msg.key)}
      {#if msg.kind === 'system'}
        <div
          data-testid="chat-system-msg"
          class="my-0.5 rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-center text-[11px] leading-snug text-muted"
        >
          <span>{msg.body}</span>
          <span class="ml-1.5 tabular-nums opacity-70">{formatClockTime(msg.createdAtMs)}</span>
        </div>
      {:else}
        <div
          data-testid="chat-msg"
          data-msg-status={msg.status}
          class="flex max-w-[90%] flex-col gap-1 {msg.senderId === selfId ? 'self-end items-end' : 'self-start items-start'}"
        >
          {#if msg.senderId !== selfId}
            <div class="flex items-center gap-1 px-1 text-[11px] text-muted">
              <span>{msg.senderAvatar}</span>
              <span>{msg.senderName}</span>
            </div>
          {/if}

          {#if msg.kind === 'sticker' && msg.stickerUrl}
            <div class="rounded-xl bg-surface-2/40 p-1">
              <img
                src={msg.stickerUrl}
                alt={msg.body || 'Стикер'}
                loading="lazy"
                decoding="async"
                class="h-24 w-24 object-contain"
              />
            </div>
          {:else}
            <div
              class="rounded-2xl px-3 py-2 text-sm leading-snug break-words whitespace-pre-wrap {msg.senderId === selfId
                ? 'bg-accent/20 text-ink border border-accent/40'
                : 'bg-surface-2 text-ink border border-border/70'}"
            >
              {msg.body}
            </div>
          {/if}

          <div class="flex items-center gap-1.5 px-1 text-[10px] text-muted tabular-nums">
            <span>{formatClockTime(msg.createdAtMs)}</span>
            {#if msg.senderId === selfId}
              <span
                class={msg.status === 'failed'
                  ? 'text-danger'
                  : msg.status === 'delivered'
                    ? 'text-ok'
                    : 'text-muted'}
              >
                {statusLabel(msg.status)}
              </span>
              {#if msg.status === 'failed' && msg.clientMsgId}
                <button
                  type="button"
                  onclick={() => msg.clientMsgId && onRetryMessage(msg.clientMsgId)}
                  aria-label="Повторить отправку"
                  data-testid="chat-retry-btn"
                  class="inline-flex items-center gap-0.5 text-accent hover:underline"
                >
                  <RotateCcw size={10} />
                  Повторить
                </button>
              {/if}
            {/if}
          </div>
          {#if msg.senderId === selfId && msg.status === 'failed' && msg.errorText}
            <p class="px-1 text-[10px] text-danger">{msg.errorText}</p>
          {/if}
        </div>
      {/if}
    {/each}
  </div>

  <div class="min-h-5 px-3.5 text-[11px] text-accent" aria-live="polite">
    {#if typingUsers.length > 0}
      <span data-testid="chat-typing">{formatTypingLabel(typingUsers)}</span>
    {/if}
  </div>

  {#if activePopover !== 'none'}
    <div class="border-t border-border bg-surface p-2">
      {#if activePopover === 'emoji'}
        <EmojiPicker onSelect={handleSelectEmoji} />
      {:else}
        <StickerPicker
          {customStickers}
          uploading={uploadingSticker}
          uploadError={stickerUploadError}
          onSelectSticker={handleSelectSticker}
          {onUploadSticker}
          onRefreshCustom={onRefreshCustomStickers}
        />
      {/if}
    </div>
  {/if}

  <div class="flex items-center justify-between gap-1 border-t border-border px-2.5 py-1.5">
    {#each REACTION_EMOJIS as emoji (emoji)}
      <button
        type="button"
        onclick={() => onSendReaction(emoji)}
        aria-label={`Отправить реакцию ${emoji}`}
        data-testid={`reaction-btn-${emoji}`}
        class="flex min-h-9 flex-1 items-center justify-center rounded-lg bg-surface-2/70 text-lg transition-transform hover:scale-105 hover:bg-surface-2 active:scale-95"
      >
        {emoji}
      </button>
    {/each}
  </div>

  <form
    onsubmit={handleSubmit}
    class="flex items-center gap-1.5 border-t border-border p-2"
  >
    <button
      type="button"
      onclick={() => {
        activePopover = activePopover === 'emoji' ? 'none' : 'emoji';
      }}
      aria-label="Выбрать эмодзи"
      aria-pressed={activePopover === 'emoji'}
      data-testid="emoji-picker-btn"
      class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border transition-colors {activePopover === 'emoji'
        ? 'border-accent bg-accent/15 text-accent'
        : 'border-border bg-surface-2 text-muted hover:border-accent hover:text-ink'}"
    >
      <Smile size={18} />
    </button>
    <button
      type="button"
      onclick={() => {
        activePopover = activePopover === 'sticker' ? 'none' : 'sticker';
      }}
      aria-label="Открыть стикеры"
      aria-pressed={activePopover === 'sticker'}
      data-testid="sticker-picker-btn"
      class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border transition-colors {activePopover === 'sticker'
        ? 'border-accent bg-accent/15 text-accent'
        : 'border-border bg-surface-2 text-muted hover:border-accent hover:text-ink'}"
    >
      <Sticker size={18} />
    </button>
    <input
      bind:this={inputEl}
      bind:value={draft}
      oninput={(e) => onInputTyping((e.currentTarget as HTMLInputElement).value)}
      type="text"
      maxlength="1000"
      placeholder="Сообщение…"
      data-testid="chat-input"
      class="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
    />
    <button
      type="submit"
      disabled={!draft.trim()}
      aria-label="Отправить сообщение"
      data-testid="chat-send-btn"
      class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-bg transition-colors hover:bg-accent-hover disabled:opacity-40"
    >
      <Send size={18} />
    </button>
  </form>
</aside>

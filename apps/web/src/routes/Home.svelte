<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { ArrowRight, Download, Lock, Share, Users, X } from '@lucide/svelte';
  import BrandMark from '../components/BrandMark.svelte';
  import { createRoom } from '../lib/api';
  import { AVATAR_CHOICES, loadProfile, saveProfile } from '../lib/profile';
  import { isIosSafari, isStandalone, observeInstallPrompt } from '../lib/pwa';

  type Props = {
    onEnterRoom: (roomId: string) => void;
  };

  let { onEnterRoom }: Props = $props();

  const initialProfile = loadProfile();
  let name = $state(initialProfile.name);
  let avatar = $state(initialProfile.avatar);
  let password = $state('');
  let maxParticipants = $state(2);
  let joinInput = $state('');
  let creating = $state(false);
  let error = $state('');

  let canInstall = $state(false);
  let showIosHint = $state(false);
  let installCtrl: ReturnType<typeof observeInstallPrompt> | null = null;

  function persistProfile(): void {
    const cleanName = name.trim() || 'Зритель';
    saveProfile({
      clientId: initialProfile.clientId,
      name: cleanName,
      avatar,
    });
  }

  function parseRoomInput(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const url = new URL(trimmed);
      const match = /^\/r\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
      return match ? (match[1] ?? null) : null;
    } catch {
      const match = /^(?:\/r\/)?([A-Za-z0-9_-]{16,64})\/?$/.exec(trimmed);
      return match ? (match[1] ?? null) : null;
    }
  }

  async function handleCreate(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = '';
    persistProfile();
    creating = true;
    const trimmedPwd = password.trim();
    const res = await createRoom({
      password: trimmedPwd || undefined,
      maxParticipants,
    });
    creating = false;
    if (!res.ok) {
      error = res.error;
      return;
    }
    if (trimmedPwd) {
      try {
        sessionStorage.setItem(`wt_room_pwd_${res.data.roomId}`, trimmedPwd);
      } catch {
        // Ignore sessionStorage failures.
      }
    }
    onEnterRoom(res.data.roomId);
  }

  function handleJoin(event: SubmitEvent): void {
    event.preventDefault();
    error = '';
    const parsed = parseRoomInput(joinInput);
    if (!parsed) {
      error = 'Вставьте ссылку вида /r/... или код комнаты (от 16 символов).';
      return;
    }
    persistProfile();
    onEnterRoom(parsed);
  }

  async function handleInstallClick(): Promise<void> {
    await installCtrl?.promptInstall();
  }

  function dismissIosHint(): void {
    showIosHint = false;
    try {
      localStorage.setItem('wt_ios_install_dismissed', '1');
    } catch {
      // Ignore storage failures.
    }
  }

  onMount(() => {
    installCtrl = observeInstallPrompt((available) => {
      canInstall = available;
    });
    if (isIosSafari() && !isStandalone()) {
      try {
        showIosHint = localStorage.getItem('wt_ios_install_dismissed') !== '1';
      } catch {
        showIosHint = true;
      }
    }
  });

  onDestroy(() => {
    installCtrl?.destroy();
  });
</script>

<div class="cinema-ambient safe-x safe-bottom flex min-h-dvh w-full flex-col">
  <header class="safe-top mx-auto flex w-full max-w-4xl items-center justify-between gap-3 py-4">
    <div class="flex items-center gap-2.5">
      <BrandMark size={30} />
      <span class="text-base font-semibold tracking-tight text-ink sm:text-lg">Смотрим вместе</span>
    </div>

    {#if canInstall}
      <button
        type="button"
        onclick={handleInstallClick}
        data-testid="install-app-btn"
        class="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-3.5 text-[13px] font-medium text-ink transition-colors duration-200 hover:border-accent"
      >
        <Download size={16} class="text-accent" />
        Установить приложение
      </button>
    {/if}
  </header>

  <main class="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center py-6 sm:py-10">
    <div class="mb-8 sm:mb-10">
      <h1 class="text-[clamp(2rem,5vw,3.25rem)] leading-[1.08] font-semibold tracking-[-0.03em] text-ink">
        Кинотеатр на двоих
      </h1>
      <p class="mt-3 max-w-[54ch] text-[15px] leading-relaxed text-muted">
        Вставьте ссылку на YouTube, VK Видео, Rutube или видеофайл. Пауза, перемотка и чат идут синхронно.
      </p>
    </div>

    <div class="overflow-hidden rounded-2xl border border-border bg-surface/95">
      <section class="border-b border-border p-5 sm:p-6">
        <h2 class="mb-3.5 text-[15px] font-medium text-ink">Ваш профиль</h2>
        <div class="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Аватар">
            {#each AVATAR_CHOICES as emoji}
              <button
                type="button"
                onclick={() => {
                  avatar = emoji;
                  persistProfile();
                }}
                class="flex h-11 w-11 items-center justify-center rounded-xl border text-xl transition-colors duration-150 {avatar === emoji
                  ? 'border-accent bg-accent/18'
                  : 'border-border bg-surface-2 hover:border-muted'}"
                aria-label={`Выбрать аватар ${emoji}`}
                aria-checked={avatar === emoji}
                role="radio"
              >
                {emoji}
              </button>
            {/each}
          </div>
          <label class="flex flex-1 flex-col gap-1.5 text-[13px] text-muted">
            Имя
            <input
              type="text"
              maxlength="32"
              bind:value={name}
              onblur={persistProfile}
              placeholder="Как вас называть?"
              data-testid="profile-name"
              class="min-h-11 rounded-xl border border-border bg-bg px-3.5 text-base text-ink transition-colors duration-150 outline-none focus:border-accent sm:text-[15px]"
            />
          </label>
        </div>
      </section>

      <div class="grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
        <form onsubmit={handleCreate} class="flex flex-col gap-4 p-5 sm:p-6">
          <h2 class="text-[15px] font-medium text-ink">Создать комнату</h2>

          <label class="flex flex-col gap-1.5 text-[13px] text-muted">
            <span class="flex items-center gap-1.5"><Lock size={14} /> Пароль (необязательно)</span>
            <input
              type="password"
              maxlength="128"
              bind:value={password}
              placeholder="Без пароля"
              data-testid="create-password"
              class="min-h-11 rounded-xl border border-border bg-bg px-3.5 text-base text-ink transition-colors duration-150 outline-none focus:border-accent sm:text-[15px]"
            />
          </label>

          <label class="flex flex-col gap-1.5 text-[13px] text-muted">
            <span class="flex items-center gap-1.5"><Users size={14} /> Максимум участников</span>
            <input
              type="number"
              min="2"
              max="10"
              bind:value={maxParticipants}
              data-testid="create-max-participants"
              class="min-h-11 rounded-xl border border-border bg-bg px-3.5 text-base text-ink tabular-nums transition-colors duration-150 outline-none focus:border-accent sm:text-[15px]"
            />
          </label>

          <button
            type="submit"
            disabled={creating}
            data-testid="create-room-btn"
            class="mt-auto min-h-11 rounded-xl bg-accent px-4 text-[15px] font-semibold text-bg transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
          >
            {creating ? 'Создаём…' : 'Создать комнату'}
          </button>
        </form>

        <form onsubmit={handleJoin} class="flex flex-col gap-4 p-5 sm:p-6">
          <h2 class="text-[15px] font-medium text-ink">Войти по ссылке</h2>
          <p class="text-[13px] leading-relaxed text-muted">
            Если партнёр уже создал комнату, вставьте присланную ссылку или код целиком.
          </p>
          <label class="flex flex-col gap-1.5 text-[13px] text-muted">
            Ссылка или код комнаты
            <input
              type="text"
              bind:value={joinInput}
              placeholder="https://.../r/..."
              data-testid="join-input"
              class="min-h-11 rounded-xl border border-border bg-bg px-3.5 text-base text-ink transition-colors duration-150 outline-none focus:border-accent sm:text-[15px]"
            />
          </label>

          <button
            type="submit"
            data-testid="join-room-btn"
            class="mt-auto flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface-2 px-4 text-[15px] font-medium text-ink transition-colors duration-150 hover:border-accent"
          >
            Войти
            <ArrowRight size={16} />
          </button>
        </form>
      </div>
    </div>

    {#if error}
      <p
        role="alert"
        data-testid="home-error"
        class="mt-5 rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-[13px] text-danger"
      >
        {error}
      </p>
    {/if}

    {#if showIosHint}
      <div
        data-testid="ios-install-hint"
        class="mt-6 flex items-center justify-between gap-3 border-t border-border/80 pt-4 text-[13px] text-muted"
      >
        <p class="flex items-center gap-2 leading-snug">
          <Share size={15} class="shrink-0 text-accent" />
          <span>На iPhone нажмите «Поделиться», затем «На экран Домой», чтобы открывать без адресной строки.</span>
        </p>
        <button
          type="button"
          onclick={dismissIosHint}
          aria-label="Скрыть подсказку"
          class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>
    {/if}
  </main>
</div>

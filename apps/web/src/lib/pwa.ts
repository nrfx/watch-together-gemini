export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

export function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isSafari;
}

export function observeInstallPrompt(
  onAvailabilityChange: (canInstall: boolean) => void,
): { promptInstall: () => Promise<boolean>; destroy: () => void } {
  if (typeof window === 'undefined') {
    return {
      promptInstall: async () => false,
      destroy: () => {},
    };
  }

  let deferred: BeforeInstallPromptEvent | null = null;

  const onBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    onAvailabilityChange(true);
  };

  const onAppInstalled = () => {
    deferred = null;
    onAvailabilityChange(false);
  };

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);

  return {
    async promptInstall(): Promise<boolean> {
      if (!deferred) return false;
      const evt = deferred;
      deferred = null;
      await evt.prompt();
      const choice = await evt.userChoice;
      onAvailabilityChange(false);
      return choice.outcome === 'accepted';
    },
    destroy() {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    },
  };
}

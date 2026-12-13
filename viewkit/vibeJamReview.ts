declare global {
  interface Window {
    VibeJam?: { openReview?: () => void | Promise<void> };
  }
}

export function scheduleVibeJamReview(panel: HTMLDivElement | null) {
  if (!panel || !import.meta.env.VITE_VIBEJAM_GAME_ID?.trim()) return;

  const timer = window.setTimeout(async () => {
    try {
      await window.VibeJam?.openReview?.();
    } catch {
      // A avaliação é opcional e o placar continua visível.
    }
  }, 1_500);

  return () => window.clearTimeout(timer);
}

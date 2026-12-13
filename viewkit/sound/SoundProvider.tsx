import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { SoundEngine, SoundSnapshot } from "./engine";

// Liga o motor de som à interface: um provedor (main.tsx), o gancho `useSound` (App) e o botão Som (HUD).
// Sem provedor (testes, vistas isoladas) nada toca e o botão nem aparece.

const SoundContext = createContext<SoundEngine | null>(null);

const SILENT: SoundSnapshot = { enabled: false, musicEnabled: false, supported: false };
const inert: SoundEngine = {
  getSnapshot: () => SILENT,
  subscribe: () => () => {},
  setEnabled: () => {},
  setMusicEnabled: () => {},
  setMusicScene: () => {},
  setIndoors: () => {},
  setVisible: () => {},
  noteGesture: () => {},
  notify: () => null,
  play: () => false,
  stopAll: () => {},
};

/**
 * Só gestos confiáveis liberam o áudio na aba (eventos sintéticos e cliques programáticos não valem). Seguem os eventos
 * que o navegador reconhece como ativação: botão do mouse ao apertar; toque e caneta ao soltar (apertar ainda pode virar
 * rolagem); teclado ao apertar (menos Esc); e o clique confiável, como garantia para leitores de tela.
 */
export function isActivation(event: Pick<Event, "isTrusted" | "type"> & { readonly pointerType?: string; readonly key?: string }): boolean {
  if (!event.isTrusted) return false;
  switch (event.type) {
    case "pointerdown":
      return event.pointerType === "mouse";
    case "pointerup":
      return event.pointerType !== "mouse";
    case "keydown":
      return event.key !== "Escape";
    case "click":
      return true;
    default:
      return false;
  }
}

export function SoundProvider({ engine, children }: { engine: SoundEngine; children: ReactNode }) {
  useEffect(() => {
    const onGesture = (event: Event) => {
      if (isActivation(event)) engine.noteGesture();
    };
    const onVisibility = () => engine.setVisible(!document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    const types = ["pointerdown", "pointerup", "keydown", "click"] as const;
    for (const type of types) window.addEventListener(type, onGesture, true);
    return () => {
      for (const type of types) window.removeEventListener(type, onGesture, true);
      document.removeEventListener("visibilitychange", onVisibility);
      engine.setVisible(false);
      engine.stopAll();
    };
  }, [engine]);
  return <SoundContext.Provider value={engine}>{children}</SoundContext.Provider>;
}

/** O motor de som do provedor (ou um motor mudo, sem provedor). */
export function useSound(): SoundEngine {
  return useContext(SoundContext) ?? inert;
}

/** Botão Som ligado/desligado. Um só no HUD da partida; ausente sem provedor. */
export function SoundToggle({ className = "town-icon-button", iconOn, iconOff, labelClassName }: { className?: string; iconOn?: ReactNode; iconOff?: ReactNode; labelClassName?: string }) {
  const engine = useContext(SoundContext);
  const { enabled, supported } = useSyncExternalStore(
    engine?.subscribe ?? inert.subscribe,
    engine?.getSnapshot ?? inert.getSnapshot,
  );
  if (!engine) return null;
  const on = enabled && supported;
  return (
    <button
      type="button"
      className={`${className} proto-sound-button`}
      aria-label={supported ? "Som" : "Som indisponível"}
      aria-pressed={supported ? on : undefined}
      disabled={!supported}
      title={supported ? (on ? "Som ligado (clique para desligar)" : "Som desligado (clique para ligar)") : "Este navegador não permite som"}
      data-sound={on ? "on" : "off"}
      onClick={() => engine.setEnabled(!enabled)}
    >
      {(on ? iconOn : iconOff) ?? (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          {on ? (
            <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.6a7.8 7.8 0 0 1 0 10.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          ) : (
            <path d="m15.5 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          )}
        </svg>
      )}
      <span className={labelClassName}>Som</span>
    </button>
  );
}

export function MusicToggle({ className = "town-icon-button", labelClassName }: { className?: string; labelClassName?: string }) {
  const engine = useContext(SoundContext);
  const { musicEnabled, supported } = useSyncExternalStore(
    engine?.subscribe ?? inert.subscribe,
    engine?.getSnapshot ?? inert.getSnapshot,
  );
  if (!engine) return null;
  return (
    <button
      type="button"
      className={`${className} proto-music-button`}
      aria-label={supported ? "Música" : "Música indisponível"}
      aria-pressed={supported ? musicEnabled : undefined}
      disabled={!supported}
      title={supported ? (musicEnabled ? "Música ligada" : "Música desligada") : "Este navegador não permite música"}
      onClick={() => engine.setMusicEnabled(!musicEnabled)}
    >
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
        <path d="M9 17V5l11-2v12M9 8l11-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <ellipse cx="6" cy="17.5" rx="3.5" ry="2.5" fill="currentColor" />
        <ellipse cx="17" cy="15.5" rx="3.5" ry="2.5" fill="currentColor" />
      </svg>
      <span className={labelClassName}>Música</span>
    </button>
  );
}

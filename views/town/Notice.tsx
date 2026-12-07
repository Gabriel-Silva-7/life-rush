import { useEffect, useState } from "react";

/**
 * Último aviso informativo, guardado até o jogador fechar. Cada jogada nova (`stamp` diferente) com texto troca o
 * aviso; uma jogada sem texto (`quiet`, ex.: a caminhada, que já aparece no relógio) não apaga o que estava aberto.
 */
export function useStickyNotice(text: string, stamp: unknown, quiet: boolean): { readonly text: string; readonly close: () => void } {
  const [seen, setSeen] = useState(stamp);
  const [shown, setShown] = useState(quiet ? "" : text);
  if (seen !== stamp) {
    setSeen(stamp);
    if (text && !quiet) setShown(text);
  }
  return { text: shown, close: () => setShown("") };
}

/** Há um diálogo ou a escolha de viagem aberta: o Esc é deles, não do aviso. */
function escapeTaken(): boolean {
  return document.querySelector('[role="dialog"], [aria-modal="true"], .town-trip') !== null;
}

/**
 * O aviso na tela: fica até o jogador fechar, pelo botão “Fechar” ou pela tecla Esc. O texto também vai para leitores de
 * tela (`role="status"`), mesmo quando o aviso visível está escondido.
 */
export function StickyNotice({ text, onClose, hidden = false }: { text: string; onClose: () => void; hidden?: boolean }) {
  const open = text !== "" && !hidden;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || escapeTaken()) return;
      onClose();
    };
    // Na captura: o diálogo que o mesmo Esc fecha ainda está na tela quando o aviso decide.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
  if (!open) return <p className="sr-only" role="status">{hidden ? "" : text}</p>;
  return (
    <div className="town-toast" data-sticky="true">
      <p role="status">{text}</p>
      <button type="button" className="town-toast-close" aria-label="Fechar aviso" onClick={onClose}>
        Fechar
      </button>
    </div>
  );
}

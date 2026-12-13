import { useCallback, useEffect, useState } from "react";

const NOTICE_MS = 4000;

/** Uma jogada sem aviso visual (como a caminhada) preserva o aviso anterior até ele expirar. */
export function useNotice(text: string, stamp: unknown, quiet: boolean, persistent: boolean) {
  const [seen, setSeen] = useState(stamp);
  const [shown, setShown] = useState(() => quiet || !text ? null : { text, persistent, visible: true });
  const [focused, setFocused] = useState(false);
  if (seen !== stamp) {
    setSeen(stamp);
    if (text && !quiet) setShown({ text, persistent, visible: true });
  }
  const close = useCallback(() => {
    setFocused(false);
    setShown(null);
  }, []);
  useEffect(() => {
    if (!shown?.visible || shown.persistent || focused) return;
    const timer = window.setTimeout(() => setShown({ ...shown, visible: false }), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [shown, focused]);
  return { text: shown?.text ?? "", visible: shown?.visible ?? false, close, setFocused };
}

/** Há um diálogo ou uma escolha de viagem aberta e o Esc fecha essa tela primeiro. */
function escapeTaken(): boolean {
  return document.querySelector('[role="dialog"], [aria-modal="true"], .town-trip') !== null;
}

export function TownNotice({ text, visible, close, setFocused, hidden = false }: ReturnType<typeof useNotice> & { hidden?: boolean }) {
  const open = visible && !hidden;
  useEffect(() => {
    if (!open) {
      setFocused(false);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || escapeTaken()) return;
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, close, setFocused]);

  return (
    <div className={open ? "town-toast" : undefined} data-notice={open ? "" : undefined}>
      <p className={open ? undefined : "sr-only"} role="status" aria-atomic="true">{text}</p>
      {open && (
        <button type="button" className="town-toast-close" aria-label="Fechar aviso"
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={close}>
          Fechar
        </button>
      )}
    </div>
  );
}

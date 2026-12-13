import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { HoursTarget } from "../../viewkit/hours";

// Estado de tela da prévia de horas: quem está sendo visto (mouse, foco ou toque) e onde o relógio lê. Só guarda o ALVO;
// o custo é calculado na hora de desenhar, com o estado atual, então a prévia nunca fica velha.

export interface PreviewApi {
  readonly show: (source: string, target: HoursTarget) => void;
  readonly hide: (source: string) => void;
}

const idle: PreviewApi = { show: () => undefined, hide: () => undefined };

export const PreviewContext = createContext<PreviewApi>(idle);

/**
 * Alvos vistos agora, cada um com a sua origem (mapa, lista, menu). Vale o mais recente; ao sair dele, volta o anterior
 * que ainda estiver visto (por exemplo, o botão com foco quando o mouse sai de outro).
 */
export function usePreviewState(): { readonly target: HoursTarget | null; readonly api: PreviewApi } {
  const [entries, setEntries] = useState<readonly (readonly [string, HoursTarget])[]>([]);
  const show = useCallback((source: string, target: HoursTarget) => {
    setEntries((current) => [...current.filter(([key]) => key !== source), [source, target]]);
  }, []);
  const hide = useCallback((source: string) => {
    setEntries((current) => (current.some(([key]) => key === source) ? current.filter(([key]) => key !== source) : current));
  }, []);
  const api = useMemo(() => ({ show, hide }), [show, hide]);
  return { target: entries.at(-1)?.[1] ?? null, api };
}

/** Mostra `target` no relógio enquanto ele existir (ou `null` para nada), e some junto com quem o pediu. */
export function useHoursTarget(source: string, target: HoursTarget | null, api?: PreviewApi): void {
  const context = useContext(PreviewContext);
  const { show, hide } = api ?? context;
  const key = target ? JSON.stringify(target) : "";
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    if (latest.current) show(source, latest.current);
    else hide(source);
  }, [source, key, show, hide]);
  useEffect(() => () => hide(source), [source, hide]);
}

/**
 * Toque em dois passos: o primeiro toque de dedo ou caneta só mostra a prévia (arma o botão) e o segundo confirma. Mouse e
 * teclado não passam por aqui: eles já veem a prévia ao passar ou focar, e o clique ou Enter confirma de uma vez.
 */
export function useTouchArm() {
  const [armed, setArmed] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const pointer = useRef("mouse");
  return {
    armed,
    info,
    setInfo,
    onPointerDown: (event: PointerEvent) => {
      pointer.current = event.pointerType || "mouse";
    },
    onKeyDown: () => {
      pointer.current = "keyboard";
    },
    /** Chame no clique de `key`: devolve `true` quando o toque só armou o botão (nada deve ser confirmado ainda). */
    tap: (key: string): boolean => {
      const touch = pointer.current === "touch" || pointer.current === "pen";
      if (!touch) return false;
      if (armed === key) {
        setArmed(null);
        return false;
      }
      setArmed(key);
      return true;
    },
    disarm: () => setArmed(null),
    /** Última forma de entrada vista no menu (`mouse`, `touch`, `pen` ou `keyboard`). */
    lastInput: (): string => pointer.current,
  };
}

export type TouchArm = ReturnType<typeof useTouchArm>;

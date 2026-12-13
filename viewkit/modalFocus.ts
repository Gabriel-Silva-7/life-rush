import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent } from "react";

const focusable = 'button, a[href], input, select, textarea, summary, [tabindex]';

function tabStops(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(focusable)].filter((element) =>
    element.tabIndex >= 0 &&
    !element.matches(":disabled") &&
    !element.closest("[hidden], [inert]") &&
    (element.tagName === "SUMMARY" || !element.closest("details:not([open])")) &&
    getComputedStyle(element).visibility === "visible" &&
    !Array.from(ancestors(element)).some((parent) => getComputedStyle(parent).display === "none") &&
    (!(element instanceof HTMLInputElement) || element.type !== "radio" || element.checked ||
      ![...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].some((radio) => radio.name === element.name)),
  );
}

function* ancestors(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) yield node;
}

const dialogs: HTMLElement[] = [];
const isolated = new Set<Element>();
let observer: MutationObserver | undefined;

function topDialog() {
  return dialogs.at(-1);
}

function isolateDialog() {
  const top = topDialog();
  const outside = new Set<Element>();
  if (top) {
    for (const node of ancestors(top)) {
      if (node === document.body) break;
      for (const sibling of node.parentElement?.children ?? []) {
        if (sibling !== node && !sibling.hasAttribute("data-modal-backdrop")) outside.add(sibling);
      }
    }
  }
  for (const node of isolated) {
    if (outside.has(node)) continue;
    node.removeAttribute("inert");
    isolated.delete(node);
  }
  for (const node of outside) {
    if (node.hasAttribute("inert")) continue;
    node.setAttribute("inert", "");
    isolated.add(node);
  }
}

/** Mantém a interação e a leitura no diálogo ativo, inclusive quando outro painel abre por cima. */
export function useModalFocus(id: string | null, onEscape?: () => void, initial?: string, returnTo?: string) {
  const dialog = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!id || !node) return;
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && active !== document.body && !node.contains(active) ? active : null;
    const scope = node.closest(".proto");
    dialogs.push(node);
    isolateDialog();
    (initial ? node.querySelector<HTMLElement>(initial) ?? node : node).focus({ preventScroll: true });

    observer ??= new MutationObserver(isolateDialog);
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      const wasTop = topDialog() === node;
      dialogs.splice(dialogs.indexOf(node), 1);
      isolateDialog();
      if (dialogs.length === 0) observer?.disconnect();
      if (!wasTop) return;
      queueMicrotask(() => {
        if (document.activeElement !== document.body && document.activeElement !== node) return;
        const top = topDialog();
        const available = (element: HTMLElement | null | undefined) =>
          element?.isConnected && !element.closest("[inert]") && !element.matches(":disabled");
        // Com outro diálogo ainda aberto, o foco volta para dentro dele; senão, para o destino pedido, quem abriu ou a
        // entrada principal da tela.
        const fallback = scope?.querySelector<HTMLElement>(returnTo ?? "[data-game-focus]");
        const target = top ? (available(trigger) && top.contains(trigger) ? trigger : top) :
          returnTo && available(fallback) ? fallback : available(trigger) ? trigger : fallback;
        if (available(target)) target?.focus({ preventScroll: true });
      });
    };
  }, [id, initial, returnTo]);

  function onKeyDown(event: KeyboardEvent) {
    const node = dialog.current;
    if (!node || topDialog() !== node) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onEscape?.();
      return;
    }
    if (event.key !== "Tab") return;
    const items = tabStops(node);
    const target = event.shiftKey ? items.at(-1) : items[0];
    const edge = event.shiftKey ? items[0] : items.at(-1);
    const active = document.activeElement;
    if (active === edge || !items.some((item) => item === active) && (event.shiftKey || active !== node) || !target) {
      event.preventDefault();
      (target ?? node).focus();
    }
  }

  return { ref: dialog, onKeyDown };
}

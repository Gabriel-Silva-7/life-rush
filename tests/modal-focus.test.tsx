// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useModalFocus } from "../viewkit/modalFocus";

afterEach(cleanup);

function Dialog({ id, label, onClose, returnTo, children }: { id: string; label: string; onClose: () => void; returnTo?: string; children?: React.ReactNode }) {
  const focus = useModalFocus(id, onClose, undefined, returnTo);
  return (
    <section {...focus} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
      <button type="button">Primeiro</button>
      {children}
      <button type="button" onClick={onClose}>Fechar {label}</button>
    </section>
  );
}

function Screen({ initiallyOpen = false, returnTo }: { initiallyOpen?: boolean; returnTo?: string }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [inner, setInner] = useState(false);
  return (
    <div className="proto">
      <header>
        <button type="button" data-game-focus>Destinos</button>
        <button type="button" className="town-place-button">Menu do lugar</button>
        <button type="button" onClick={() => setOpen(true)}>Abrir</button>
      </header>
      {open && (
        <div className="place-scrim">
          <Dialog id="a" label="externo" returnTo={returnTo} onClose={() => setOpen(false)}>
            <button type="button" onClick={() => setInner(true)}>Abrir interno</button>
          </Dialog>
        </div>
      )}
      {inner && (
        <div className="place-scrim">
          <Dialog id="b" label="interno" onClose={() => setInner(false)} />
        </div>
      )}
    </div>
  );
}

const flush = () => act(() => Promise.resolve());

describe("foco dos diálogos", () => {
  it("prende o Tab, isola o resto da tela e devolve o foco a quem abriu", async () => {
    const user = userEvent.setup();
    render(<Screen />);
    const trigger = screen.getByRole("button", { name: "Abrir" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "externo" });
    expect(document.activeElement).toBe(dialog);
    expect(trigger.closest("header")!.hasAttribute("inert")).toBe(true);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Primeiro" }));
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fechar externo" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Primeiro" }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fechar externo" }));

    await user.keyboard("{Escape}");
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger.closest("header")!.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("um diálogo por cima isola o de baixo e, ao fechar, o foco volta para dentro dele", async () => {
    const user = userEvent.setup();
    render(<Screen />);
    await user.click(screen.getByRole("button", { name: "Abrir" }));
    const opener = screen.getByRole("button", { name: "Abrir interno" });
    await user.click(opener);
    const outer = screen.getAllByRole("dialog", { hidden: true }).find((d) => d.getAttribute("aria-label") === "externo")!;
    expect(outer.closest("[inert]")).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "interno" }));

    await user.keyboard("{Escape}");
    await flush();
    expect(screen.getByRole("dialog", { name: "externo" }).closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("aberto sem ninguém com foco (no começo da partida), ao fechar o foco vai para a entrada principal da tela", async () => {
    const user = userEvent.setup();
    render(<Screen initiallyOpen />);
    await user.click(screen.getByRole("button", { name: "Fechar externo" }));
    await flush();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Destinos" }));
  });

  it("com destino de retorno pedido, o foco vai para ele mesmo quando outro botão abriu o diálogo", async () => {
    const user = userEvent.setup();
    render(<Screen returnTo=".town-place-button" />);
    await user.click(screen.getByRole("button", { name: "Abrir" }));
    await user.click(screen.getByRole("button", { name: "Fechar externo" }));
    await flush();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Menu do lugar" }));
  });
});

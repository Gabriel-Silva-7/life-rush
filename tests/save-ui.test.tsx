// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { act as reactAct, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import impossible from "./fixtures/saves/v1-impossivel.json";
import { App } from "../src/App";
import { ackSummary, act, acceptHandoff, encodeSave, eventDefs, legalActions, newGame, objectiveDefs, objectiveIds, SAVE_VERSION, seatsOfKinds, setupSession, startSession } from "../rules";
import type { GameState, Seats, Session } from "../rules";
import { createSaveStore, SAVE_STORAGE_KEY, slotStorageKey } from "../viewkit/save";
import type { SaveStore } from "../viewkit/save";
import { createSoundEngine, SOUND_STORAGE_KEY, SoundProvider } from "../viewkit/sound";
import { makeEnv, MemoryStorage } from "./audio-doubles";
import { withLegacyMoney } from "./helpers";
import { chooseFirstEvent, endWeek, weekLeft } from "./ui";
import { renderTown } from "./town-ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 120_000 });

// Salvar e retomar pela interface real (configuração → partida → recarregar → "Continuar partida"). Regra:
// só a partida solo off-line (1 humano + 3 bots) é salva; o hot-seat (2+ humanos) nunca grava nem mexe no save solo.

const seatsFor = (humans: readonly number[]): Seats => seatsOfKinds([0, 1, 2, 3].map((slot) => (humans.includes(slot) ? "human" : "bot")));
const solo = seatsFor([0]);
const duo = seatsFor([0, 2]);

/** Armazenamento que conta as gravações (para provar o que NÃO foi gravado) e pode falhar. */
class SpyStorage extends MemoryStorage {
  writes = 0;
  failWrites = false;
  override setItem(key: string, value: string) {
    if (this.failWrites) throw new DOMException("cheio", "QuotaExceededError");
    this.writes += 1;
    super.setItem(key, value);
  }
}

interface Tab { readonly user: UserEvent; readonly unmount: () => void; readonly store: SaveStore }
/** Uma "aba": renderiza o App de verdade com o salvamento sobre o armazenamento dado (ou um motor de som, se pedido). */
function openTab(storage: MemoryStorage, options: { seed?: number; search?: string; strict?: boolean; sound?: ReturnType<typeof createSoundEngine>; initialState?: GameState; nextSeed?: () => number; download?: (name: string, text: string) => void } = {}): Tab {
  const store = createSaveStore(() => storage);
  const app = <App search={options.search ?? "?view=null"} seed={options.seed ?? 7} animate={false} withSetup saves={store} download={options.download} initialState={options.initialState} nextSeed={options.nextSeed ?? (() => 99)} />;
  const withSound = options.sound ? <SoundProvider engine={options.sound}>{app}</SoundProvider> : app;
  const view = render(options.strict ? <StrictMode>{withSound}</StrictMode> : withSound);
  return { user: userEvent.setup(), unmount: view.unmount, store };
}

/** Um passo de uma partida hot-seat nas regras (para montar uma partida concluída de 2+ humanos). */
function advanceHot(session: Session): Session {
  if (session.phase === "summary") return ackSummary(session).session;
  if (session.phase === "passing") return acceptHandoff(session).session;
  const first = legalActions(session.game!)[0]!;
  return act(session, first.type === "ChooseEvent" ? first : { type: "EndWeek" }).session;
}

const startButton = () => screen.getByRole("button", { name: "Começar a partida" });
const click = (user: UserEvent, name: string | RegExp) => user.click(screen.getByRole("button", { name }));
const setHumans = async (user: UserEvent, humans: readonly number[]) => {
  for (const slot of [0, 1, 2, 3]) await user.click(screen.getAllByRole("radio", { name: humans.includes(slot) ? "Humano" : "Bot" })[slot]);
};
const hud = () => document.querySelector("dl")?.textContent ?? "";
/** Horas do HUD da vista Null (`undefined` se não há HUD na tela). */
const hours = () => weekLeft();

/** Um clique da interface, decidido só pelo que está na tela (por isso igual com ou sem recarga no meio). */
async function stepUI(user: UserEvent): Promise<"end" | "ok"> {
  const dialog = screen.queryByRole("dialog");
  const name = dialog?.getAttribute("data-dialog");
  if (name === "pass") await user.click(within(dialog!).getByRole("button"));
  else if (name === "summary") await user.click(within(dialog!).getByRole("button", { name: "Continuar" }));
  else if (screen.queryByRole("button", { name: "Novo jogo" })) return "end";
  else if (screen.queryByRole("button", { name: "Continuar" })) await click(user, "Continuar");
  else if (document.querySelector(".fl-choice:not([aria-disabled='true'])")) await user.click(document.querySelector(".fl-choice:not([aria-disabled='true'])")!);
  else {
    const walk = screen.queryByRole("button", { name: /Universidade/ });
    if (hours() === "30 h" && walk && !walk.hasAttribute("disabled")) await user.click(walk);
    else await endWeek(user);
  }
  return "ok";
}
async function steps(user: UserEvent, count: number) {
  for (let i = 0; i < count; i++) if ((await stepUI(user)) === "end") return;
}

/** O save atual, já em objeto (`null` se ainda não há). */
const savedOf = (storage: MemoryStorage) => {
  const text = storage.getItem(SAVE_STORAGE_KEY);
  return text === null ? null : (JSON.parse(text) as { seenWeek: number; session: { phase: string; handoff: { reason: string } | null; game: { week: number } } });
};

/**
 * Joga até o save chegar à semana `until` (a primeira vez) e devolve o texto do save, que tem a sessão inteira (RNG e
 * bots incluídos). Com `reload`, fecha a aba e reabre ("Continuar partida") depois de CADA mudança do save até a semana
 * `reloadUntil`: passagem inicial, meio do turno, passagem de turno, resumo, semana nova. A condição é lógica (o save),
 * não uma contagem de cliques, porque retomar 2+ humanos pode pedir um clique de passagem a mais.
 */
async function replay(configure: (tab: Tab) => Promise<void>, until: number, reload: boolean, reloadUntil = 3): Promise<{ text: string; reloads: number }> {
  const storage = new MemoryStorage();
  let tab = openTab(storage);
  await configure(tab);
  let last = storage.getItem(SAVE_STORAGE_KEY);
  let reloads = 0;
  for (let guard = 0; guard < 600; guard++) {
    const save = savedOf(storage)!;
    if (save.session.game.week >= until) break;
    if (reload && save.session.game.week <= reloadUntil && storage.getItem(SAVE_STORAGE_KEY) !== last) {
      tab.unmount();
      tab = openTab(storage);
      await click(tab.user, "Continuar partida");
      expect(savedOf(storage)).toEqual(save);
      reloads++;
    }
    last = storage.getItem(SAVE_STORAGE_KEY);
    await stepUI(tab.user);
  }
  const text = storage.getItem(SAVE_STORAGE_KEY)!;
  tab.unmount();
  return { text, reloads };
}

describe("replay real: fechar e reabrir não muda a partida solo", () => {
  it("solo (1+3): recarregar depois de cada mudança do save termina no MESMO estado, RNG e bots de quem nunca parou", async () => {
    const configure = async (tab: Tab) => { await click(tab.user, "Começar a partida"); };
    const straight = await replay(configure, 5, false);
    const reloaded = await replay(configure, 5, true, 4);
    expect(reloaded.reloads).toBeGreaterThan(8);
    expect(reloaded.text).toBe(straight.text);
    expect(JSON.parse(straight.text).session.game.week).toBe(5);
  });

  it("solo: a recarga no resumo da semana mostra o resumo de novo; depois de visto, ele não volta; continuar não grava", async () => {
    const storage = new SpyStorage();
    let tab = openTab(storage);
    await click(tab.user, "Começar a partida");
    await tab.user.click(document.querySelector(".fl-choice:not([aria-disabled='true'])")!);
    await endWeek(tab.user);
    expect(screen.getByRole("heading", { name: "Resumo da semana 1" })).toBeTruthy();
    const before = storage.getItem(SAVE_STORAGE_KEY);
    tab.unmount();

    const writes = storage.writes;
    tab = openTab(storage);
    await click(tab.user, "Continuar partida");
    expect(screen.getByRole("heading", { name: "Resumo da semana 1" })).toBeTruthy();
    expect(storage.writes).toBe(writes); // continuar não grava
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(before);
    await click(tab.user, "Continuar"); // viu o resumo
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).seenWeek).toBe(1);
    const shown = hud();
    tab.unmount();

    tab = openTab(storage);
    await click(tab.user, "Continuar partida");
    expect(screen.queryByRole("heading", { name: /Resumo da semana/ })).toBeNull();
    expect(hud()).toBe(shown);
  });

  it("solo com o humano no lugar 3 (bots antes dele) também recarrega e continua no mesmo ponto", async () => {
    const storage = new SpyStorage();
    let tab = openTab(storage);
    await tab.user.click(screen.getAllByRole("radio", { name: "Humano" })[2]);
    await tab.user.click(screen.getAllByRole("radio", { name: "Bot" })[0]);
    await click(tab.user, "Começar a partida");
    await steps(tab.user, 2);
    const shown = hud();
    const saved = storage.getItem(SAVE_STORAGE_KEY);
    expect(JSON.parse(saved!).session.holder).toBe(2);
    tab.unmount();
    tab = openTab(storage);
    await click(tab.user, "Continuar partida");
    expect(hud()).toBe(shown);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
  });
});

describe("hot-seat (2+ humanos) nunca grava e não toca no save solo", () => {
  it("jogar um hot-seat inteiro de início (passagem, vez, resumo) não chama getItem nem setItem da chave de save", async () => {
    const reads: string[] = [];
    class Reads extends SpyStorage {
      override getItem(key: string) { reads.push(key); return super.getItem(key); }
    }
    const storage = new Reads();
    const store = createSaveStore(() => storage);
    const view = render(<App search="?view=null" seed={7} animate={false} withSetup saves={store} />);
    const user = userEvent.setup();
    reads.length = 0; // a leitura ao abrir a configuração (saber se há save) é esperada
    await setHumans(user, [0, 2]);
    await click(user, "Começar a partida");
    for (let guard = 0; !screen.queryByRole("dialog", { name: /Resumo da semana 1/ }) && guard < 40; guard++) await stepUI(user);
    expect(screen.getByRole("dialog", { name: "Resumo da semana 1" })).toBeTruthy();
    await steps(user, 6);
    expect(storage.writes).toBe(0);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBeNull();
    expect(reads.filter((key) => key === SAVE_STORAGE_KEY).length).toBe(1); // só a minha conferência acima
    view.unmount();
  });

  it("com um save solo em andamento, iniciar e jogar um hot-seat não o apaga nem o sobrescreve e NÃO pede confirmação", async () => {
    const storage = new SpyStorage();
    const first = openTab(storage, { seed: 3 });
    await click(first.user, "Começar a partida");
    await steps(first.user, 4);
    const saved = storage.getItem(SAVE_STORAGE_KEY)!;
    first.unmount();
    cleanup();
    const writes = storage.writes;

    const tab = openTab(storage, { seed: 5 });
    expect(screen.getByRole("button", { name: "Continuar partida" })).toBeTruthy();
    await setHumans(tab.user, [0, 2]);
    await tab.user.click(startButton());
    expect(screen.queryByRole("dialog", { name: "Substituir a partida salva?" })).toBeNull(); // não grava, então não substitui
    expect(screen.getByRole("dialog", { name: /Passe o aparelho para Jogador 1/ })).toBeTruthy();
    await steps(tab.user, 30); // joga pelo hot-seat, com passagens e resumos
    expect(storage.writes).toBe(writes);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
    tab.unmount();
    cleanup();

    // o solo continua retomável, e é o mesmo
    const again = openTab(storage, { seed: 5 });
    await click(again.user, "Continuar partida");
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
    expect(hours()).toBeDefined();
  });

  it("depois de um hot-seat, ‘Novo jogo’ volta à configuração ainda oferecendo o save solo", async () => {
    const storage = new SpyStorage();
    const first = openTab(storage, { seed: 3 });
    await click(first.user, "Começar a partida");
    await steps(first.user, 2);
    first.unmount();
    cleanup();
    const saved = storage.getItem(SAVE_STORAGE_KEY);
    const ended = (() => {
      let session = startSession(setupSession(duo, 7)).session;
      for (let guard = 0; session.game!.phase !== "ended" && guard < 4000; guard++) session = advanceHot(session);
      return session;
    })();
    const tab = openTab(storage, { seed: 5, initialState: ended.game! });
    // `initialState` abre direto na partida concluída de 2 humanos (resultado de todos); Novo jogo → configuração
    await click(tab.user, "Novo jogo");
    expect(screen.getByRole("button", { name: "Continuar partida" })).toBeTruthy();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
  });

  it("um save de 2+ humanos em disco (versão anterior) é recusado: aviso, sem botão, não é apagado, e começar solo exige confirmação", async () => {
    const storage = new SpyStorage();
    const legacy = JSON.stringify({ schemaVersion: 1, seenWeek: 0, session: withLegacyMoney(startSession(setupSession(duo, 2)).session) });
    storage.setItem(SAVE_STORAGE_KEY, legacy);
    storage.writes = 0;
    let tab = openTab(storage);
    expect(screen.getByRole("note").textContent).toMatch(/mais de um humano e não pode ser continuado/);
    expect(screen.queryByRole("button", { name: /Continuar partida|Ver resultado/ })).toBeNull();
    // hot-seat não mexe nele
    await setHumans(tab.user, [0, 2]);
    await tab.user.click(startButton());
    await steps(tab.user, 6);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(legacy);
    expect(storage.writes).toBe(0);
    tab.unmount();
    cleanup();
    // solo só substitui após confirmar
    tab = openTab(storage);
    await tab.user.click(startButton());
    await click(tab.user, "Substituir e começar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.seats.filter((seat: { kind: string }) => seat.kind === "human")).toHaveLength(1);
  });

  it("a configuração avisa, de forma discreta, que partidas com mais de um humano não são salvas (só com 2+ humanos)", async () => {
    const tab = openTab(new SpyStorage());
    const hint = () => screen.getAllByRole("status").map((status) => status.textContent).join("");
    expect(hint()).not.toMatch(/não são salvas/); // 1 humano: é a partida que salva
    await setHumans(tab.user, [0, 2]);
    expect(hint()).toBe("2 humanos e 2 bots: o aparelho passa entre os humanos. Partidas com mais de um humano não são salvas.");
    await setHumans(tab.user, [0, 1, 2, 3]);
    expect(hint()).toMatch(/4 humanos, sem bots.*Partidas com mais de um humano não são salvas\.$/);
    await setHumans(tab.user, [0]);
    expect(hint()).not.toMatch(/não são salvas/);
  });
});

describe("partida concluída", () => {
  const ended = (): Session => {
    let session = startSession(setupSession(solo, 7)).session;
    for (let guard = 0; session.game!.phase !== "ended" && guard < 4000; guard++) {
      const first = legalActions(session.game!)[0]!;
      session = act(session, first.type === "ChooseEvent" ? first : { type: "EndWeek" }).session;
    }
    return session;
  };

  it("solo concluído: o botão é “Ver resultado” (sem confirmação ao começar outra) e abre o resultado", async () => {
    const storage = new SpyStorage();
    storage.setItem(SAVE_STORAGE_KEY, encodeSave(ended(), 12)!);
    const tab = openTab(storage);
    expect(screen.queryByRole("button", { name: "Continuar partida" })).toBeNull();
    expect(document.getElementById("hs-resume-info")!.textContent).toBe("Partida concluída");
    await click(tab.user, "Ver resultado");
    await screen.findByRole("heading", { name: "Fim de jogo" });
    expect(screen.getByRole("list", { name: "Classificação final" }).querySelectorAll("li")).toHaveLength(4);
    tab.unmount();
    cleanup();
    const again = openTab(storage);
    await again.user.click(startButton()); // concluída não pede confirmação para substituir
    expect(screen.queryByRole("dialog", { name: "Substituir a partida salva?" })).toBeNull();
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.game.phase).toBe("playing");
    again.unmount();
  });
});

describe("começar nova com partida em andamento", () => {
  async function withSavedGame() {
    const storage = new SpyStorage();
    const first = openTab(storage, { seed: 3 });
    await click(first.user, "Começar a partida");
    await first.user.click(document.querySelector(".fl-choice:not([aria-disabled='true'])")!);
    const saved = storage.getItem(SAVE_STORAGE_KEY)!;
    first.unmount();
    cleanup();
    return { storage, saved };
  }

  it("mostra só a semana e o modo (nunca nomes, eventos ou objetivos) e pede confirmação acessível, com foco em Cancelar", async () => {
    const { storage, saved } = await withSavedGame();
    const tab = openTab(storage);
    expect(document.getElementById("hs-resume-info")!.textContent).toBe("Semana 1 de 12");
    expect(screen.getByRole("button", { name: "Continuar partida" }).getAttribute("aria-describedby")).toBe("hs-resume-info");
    for (const hidden of [...eventDefs.map((def) => def.label), ...objectiveIds.map((id) => objectiveDefs[id].label), ...objectiveIds.map((id) => objectiveDefs[id].text)]) {
      expect(screen.queryByText(hidden, { exact: true })).toBeNull();
    }

    await tab.user.click(startButton());
    const dialog = screen.getByRole("dialog", { name: "Substituir a partida salva?" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toMatch(/partida solo em andamento.*semana 1 de 12/);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved); // nada mudou ainda
    // Tab fica preso no diálogo
    await tab.user.tab();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Substituir e começar" }));
    await tab.user.tab();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancelar" }));
    // Esc cancela e devolve o foco ao botão de começar
    await tab.user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(startButton());
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
    // Cancelar pelo botão
    await tab.user.click(startButton());
    await click(tab.user, "Cancelar");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
    // Confirmar substitui
    await tab.user.click(startButton());
    await click(tab.user, "Substituir e começar");
    expect(storage.getItem(SAVE_STORAGE_KEY)).not.toBe(saved);
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.seed).toBe(7);
    expect(screen.queryByRole("heading", { name: "Quem joga?" })).toBeNull();
  });

  it("sem nada salvo (ou só com o salvamento ilegível) começar não pede confirmação", async () => {
    const empty = new SpyStorage();
    const tab = openTab(empty);
    expect(screen.queryByRole("button", { name: /Continuar partida|Ver resultado/ })).toBeNull();
    await tab.user.click(startButton());
    expect(screen.queryByRole("dialog", { name: "Substituir a partida salva?" })).toBeNull();
    expect(empty.getItem(SAVE_STORAGE_KEY)).not.toBeNull();
  });
});

describe("armazenamento inválido, de outra versão ou bloqueado", () => {
  it("corrompido: avisa, não oferece continuar, não apaga ao abrir e o jogo começa (substituindo só ao começar)", async () => {
    const storage = new SpyStorage();
    storage.setItem(SAVE_STORAGE_KEY, "{isto não é um save");
    storage.writes = 0;
    const tab = openTab(storage);
    expect(screen.getByRole("note").textContent).toMatch(/danificado/);
    expect(screen.queryByRole("button", { name: /Continuar partida/ })).toBeNull();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe("{isto não é um save");
    expect(storage.writes).toBe(0);
    await tab.user.click(startButton());
    await click(tab.user, "Substituir e começar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.phase).toBe("playing");
  });

  it("versão desconhecida: avisa, não tenta ler nem migrar, pede confirmação para substituir e preserva até lá", async () => {
    const storage = new SpyStorage();
    const foreign = JSON.stringify({ saveVersion: SAVE_VERSION + 1, algo: "de uma versão futura" });
    storage.setItem(SAVE_STORAGE_KEY, foreign);
    storage.writes = 0;
    const tab = openTab(storage);
    expect(screen.getByRole("note").textContent).toMatch(/Ele foi gravado por uma versão mais nova do jogo/);
    expect(screen.queryByRole("button", { name: /Continuar partida/ })).toBeNull();
    await tab.user.click(startButton());
    expect(screen.getByRole("dialog", { name: "Substituir a partida salva?" }).textContent).toMatch(/não pode ser continuado/);
    await click(tab.user, "Cancelar");
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(foreign);
    expect(storage.writes).toBe(0);
    await tab.user.click(startButton());
    await click(tab.user, "Substituir e começar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).saveVersion).toBe(SAVE_VERSION);
  });

  it("explica o bloqueio, baixa o original e exige confirmação para começar outra partida", async () => {
    const storage = new SpyStorage();
    const raw = JSON.stringify(impossible);
    storage.setItem(SAVE_STORAGE_KEY, raw);
    const download = vi.fn();
    const tab = openTab(storage, { download });

    const note = screen.getByRole("note");
    expect(note.textContent).toContain("Esse jogo salvo é de uma versão antiga e não pode ser continuado.");
    expect(note.textContent).toContain("não existe mais");
    expect(screen.queryByRole("button", { name: "Continuar partida" })).toBeNull();
    await click(tab.user, "Baixar o save (JSON)");
    expect(download).toHaveBeenCalledWith("life-rush-salvamento-automatico.json", raw);

    await click(tab.user, "Começar nova partida");
    await click(tab.user, "Cancelar");
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(raw);
    await click(tab.user, "Começar nova partida");
    await click(tab.user, "Substituir e começar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).saveVersion).toBe(SAVE_VERSION);
  });

  it("carregar um espaço com autosave bloqueado exige confirmação", async () => {
    const storage = new MemoryStorage();
    const raw = JSON.stringify(impossible);
    storage.setItem(SAVE_STORAGE_KEY, raw);
    storage.setItem(slotStorageKey(1), encodeSave(startSession(setupSession(solo, 2)).session, 0, "Cópia")!);
    const tab = openTab(storage);

    await click(tab.user, "Carregar o espaço 1");
    await click(tab.user, "Cancelar");
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(raw);
    await click(tab.user, "Carregar o espaço 1");
    await click(tab.user, "Carregar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.seed).toBe(2);
  });

  it("localStorage bloqueado (o acesso lança): avisa na configuração e a partida corre inteira na aba, sem erro", async () => {
    const store = createSaveStore(() => { throw new DOMException("bloqueado", "SecurityError"); });
    const view = render(<App search="?view=null" seed={7} animate={false} withSetup saves={store} />);
    expect(screen.getByRole("note").textContent).toMatch(/Este navegador não deixa guardar/);
    const user = userEvent.setup();
    await user.click(startButton());
    expect(screen.getByText(/Não foi possível salvar neste aparelho/)).toBeTruthy();
    await steps(user, 6); // segue jogando
    expect(hours()).toBeDefined();
    view.unmount();
  });

  it("gravação que falha no meio (cheio): aviso, o jogo continua e o último save bom fica intacto; quando volta, grava e o aviso some", async () => {
    const storage = new SpyStorage();
    const tab = openTab(storage);
    await click(tab.user, "Começar a partida");
    await steps(tab.user, 1);
    const good = storage.getItem(SAVE_STORAGE_KEY);
    storage.failWrites = true;
    await steps(tab.user, 2);
    expect(screen.getByText(/Não foi possível salvar neste aparelho/)).toBeTruthy();
    expect(hours()).toBeDefined(); // o jogo da aba segue
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(good);
    storage.failWrites = false;
    await steps(tab.user, 1);
    expect(screen.queryByText(/Não foi possível salvar neste aparelho/)).toBeNull();
    expect(storage.getItem(SAVE_STORAGE_KEY)).not.toBe(good);
  });

  it("duas abas: a aba antiga não apaga a partida mais recente da outra; aviso, jogo ainda utilizável, e ao voltar à configuração ela vê a mais nova", async () => {
    const storage = new SpyStorage();
    const old = openTab(storage, { seed: 1 });
    await click(old.user, "Começar a partida");
    await steps(old.user, 1);
    // a "outra aba" salva uma partida mais recente
    const newer = JSON.stringify({ ...JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!), seenWeek: 0, session: { ...JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session, seed: 12345 } });
    storage.setItem(SAVE_STORAGE_KEY, newer);
    await steps(old.user, 2);
    expect(screen.getByText(/Outra aba salvou uma partida mais recente/)).toBeTruthy();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(newer);
    expect(hours()).toBeDefined(); // continua jogável
    await steps(old.user, 2);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(newer);
  });
});

describe("montagem e recusa não mexem no último progresso", () => {
  it("abrir (também em StrictMode, que monta duas vezes), ficar na configuração e voltar a ela não gravam nem apagam nada", async () => {
    const storage = new SpyStorage();
    const first = openTab(storage);
    await click(first.user, "Começar a partida");
    await steps(first.user, 5);
    const saved = storage.getItem(SAVE_STORAGE_KEY);
    first.unmount();
    cleanup();
    const writes = storage.writes;
    const tab = openTab(storage, { strict: true });
    await click(tab.user, "Continuar partida");
    tab.unmount();
    openTab(storage, { strict: true });
    expect(storage.writes).toBe(writes);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(saved);
  });

  it("ação recusada não grava; a aceita seguinte grava", async () => {
    const costly = eventDefs.find((def) => def.options.some((option) => (option.money ?? 0) < 0) && def.options.some((option) => (option.money ?? 0) >= 0 && (option.hours ?? 0) >= 0))!;
    const base = newGame(4);
    const state: GameState = { ...base, weather: "normal", players: base.players.map((player, slot) => (slot === 0 ? { ...player, cash: 0, hours: 60, pendingEvent: costly.id } : { ...player, pendingEvent: null })) };
    const storage = new SpyStorage();
    // com `initialState` o App abre direto na partida retomada (sem configuração), sem gravar ao montar
    const view = render(<App search="?view=null" seed={4} animate={false} saves={createSaveStore(() => storage)} initialState={state} />);
    const user = userEvent.setup();
    expect(storage.writes).toBe(0);
    const blocked = costly.options.findIndex((option) => (option.money ?? 0) < 0);
    await user.click(document.querySelector<HTMLElement>(`.fl-choice[data-option='${blocked}']`)!);
    expect(storage.writes).toBe(0); // recusada: nada novo
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBeNull();
    await user.click(document.querySelector<HTMLElement>(".fl-choice:not([aria-disabled='true'])")!);
    expect(storage.writes).toBe(1);
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session.game.players[0].pendingEvent).toBeNull();
    view.unmount();
  });
});

describe("dados separados do Som e sem regressão do 1+3", () => {
  it("o save e o Som usam chaves diferentes no mesmo armazenamento e não se tocam; o botão Som segue funcionando", async () => {
    const env = makeEnv({ storage: new MemoryStorage() });
    const sound = createSoundEngine(env.deps);
    const tab = openTab(env.storage, { sound });
    await click(tab.user, "Começar a partida");
    sound.noteGesture();
    await click(tab.user, /^Som/);
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    const saved = env.storage.getItem(SAVE_STORAGE_KEY)!;
    expect(saved).not.toBe("on");
    expect(JSON.parse(saved).saveVersion).toBe(SAVE_VERSION);
    await steps(tab.user, 4);
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off"); // jogar não mexe na preferência
    await click(tab.user, /^Som/);
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("on");
    expect(env.storage.getItem(SAVE_STORAGE_KEY)).not.toBe(saved); // …e mudar o Som não mexe no save
    expect(JSON.parse(env.storage.getItem(SAVE_STORAGE_KEY)!).session.game).toBeDefined();
    expect([...env.storage.data.keys()].sort()).toEqual(["vj26.save", "vj26.sound"]);
    expect(env.storage.getItem(SAVE_STORAGE_KEY)).not.toContain("sound");
    tab.unmount();
  });

  it("sem o salvamento (testes e a partida solo direta) nada muda: sem botão de continuar, sem avisos", async () => {
    render(<App search="" seed={3} animate={false} withSetup />);
    expect(screen.queryByRole("button", { name: /Continuar partida|Ver resultado/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});

describe("ao recarregar com uma partida solo salva", () => {
  async function saveSolo(storage: MemoryStorage) {
    const first = openTab(storage, { seed: 3 });
    await click(first.user, "Começar a partida");
    await steps(first.user, 4);
    first.unmount();
    cleanup();
  }

  it("não retoma sozinha: a configuração abre com “Continuar partida” em destaque e com foco", async () => {
    const storage = new MemoryStorage();
    await saveSolo(storage);
    openTab(storage);
    const resume = screen.getByRole("button", { name: "Continuar partida" });
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    expect(document.activeElement).toBe(resume);
    expect(resume.closest("[data-primary='true']")).toBeTruthy();
    expect(startButton().classList.contains("is-secondary")).toBe(true);
    expect(hours()).toBeUndefined(); // nenhuma partida foi aberta
  });

  it("o hot-seat continua sem save: sem salvamento, ninguém é focado nem destacado", async () => {
    const storage = new MemoryStorage();
    const tab = openTab(storage);
    expect(screen.queryByRole("button", { name: /Continuar partida|Ver resultado/ })).toBeNull();
    expect(document.activeElement).not.toBe(startButton());
    expect(startButton().classList.contains("is-secondary")).toBe(false);
    await setHumans(tab.user, [0, 2]);
    await tab.user.click(startButton());
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBeNull();
  });

  it("editar os lugares não tira o foco do campo nem o devolve ao botão de continuar", async () => {
    const storage = new MemoryStorage();
    await saveSolo(storage);
    const tab = openTab(storage);
    const name = screen.getByLabelText("Nome do lugar 1");
    await tab.user.click(name);
    await tab.user.type(name, "x");
    expect(document.activeElement).toBe(name);
  });
});

describe("salvamento durante a partida", () => {
  it.each(["visibilitychange", "pagehide"])("recupera o último progresso em %s e reabre sem avançar", async (event) => {
    const storage = new SpyStorage();
    let tab = openTab(storage);
    await tab.user.click(startButton());
    const previous = storage.getItem(SAVE_STORAGE_KEY);
    storage.failWrites = true;
    await stepUI(tab.user);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(previous);
    storage.failWrites = false;

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      reactAct(() => (event === "pagehide" ? window : document).dispatchEvent(new Event(event)));
    } finally {
      visibility.mockRestore();
    }
    const flushed = storage.getItem(SAVE_STORAGE_KEY);
    expect(flushed).not.toBe(previous);
    const shown = hud();
    tab.unmount();
    tab = openTab(storage);
    await click(tab.user, "Continuar partida");
    expect(hud()).toBe(shown);
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(flushed);
  });

  it("salva, sobrescreve, carrega e apaga um espaço com as confirmações", async () => {
    const storage = new MemoryStorage();
    const tab = openTab(storage);
    await tab.user.click(startButton());
    await click(tab.user, "Jogos salvos");
    expect(within(screen.getByRole("list", { name: "Espaços de jogos salvos" })).getAllByRole("listitem")).toHaveLength(3);
    const name = screen.getByRole("textbox", { name: "Nome do jogo (opcional)" });
    await tab.user.type(name, "Antes do aluguel");
    await click(tab.user, "Salvar no espaço 1");
    expect(screen.getByText("Antes do aluguel")).toBeTruthy();
    expect(screen.getByText(/Jogadores: Jogador 1/)).toBeTruthy();
    const key = slotStorageKey(1);
    const first = storage.getItem(key);

    await tab.user.clear(name);
    await tab.user.type(name, "Outra cópia");
    await click(tab.user, "Salvar no espaço 1");
    await click(tab.user, "Cancelar");
    expect(storage.getItem(key)).toBe(first);
    await click(tab.user, "Salvar no espaço 1");
    await click(tab.user, "Sobrescrever");
    expect(screen.getByText("Outra cópia")).toBeTruthy();

    await click(tab.user, "Voltar ao jogo");
    await stepUI(tab.user);
    await click(tab.user, "Jogos salvos");
    await click(tab.user, "Carregar o espaço 1");
    await click(tab.user, "Carregar");
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).session).toEqual(JSON.parse(first!).session);

    await click(tab.user, "Jogos salvos");
    await click(tab.user, "Apagar o espaço 1");
    await click(tab.user, "Cancelar");
    expect(storage.getItem(key)).not.toBeNull();
    await click(tab.user, "Apagar o espaço 1");
    await click(tab.user, "Apagar");
    expect(storage.getItem(key)).toBeNull();
    expect(storage.getItem(SAVE_STORAGE_KEY)).not.toBeNull();
  });

  it("na cidade, Jogos salvos abre dentro da tela do jogo, com os estilos dela", async () => {
    const store = createSaveStore(() => new MemoryStorage());
    const user = userEvent.setup();
    await renderTown(<App search="" seed={7} animate={false} withSetup saves={store} nextSeed={() => 99} />);
    await user.click(startButton());
    await chooseFirstEvent(user);
    const open = screen.getAllByRole("button", { name: "Jogos salvos" })[0];
    expect(open.closest(".proto")).not.toBeNull();
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "Jogos salvos" });
    expect(dialog.closest(".proto")).toBe(open.closest(".proto"));
    await user.click(within(dialog).getByRole("button", { name: "Voltar ao jogo" }));
    expect(screen.queryByRole("dialog", { name: "Jogos salvos" })).toBeNull();
  });

  it("os botões dos espaços não herdam a largura toda e o texto no canto do `li button` global", () => {
    const rule = readFileSync("views/save/save.css", "utf8").match(/\.proto \.sv-button \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/width:\s*auto/);
    expect(rule).toMatch(/justify-content:\s*center/);
    expect(rule).toMatch(/align-items:\s*center/);
  });
});

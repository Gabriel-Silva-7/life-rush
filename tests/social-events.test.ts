import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import eventsData from "../content/events.json";
import newspaper from "../content/newspaper.json";
import { eventById, eventDefs, inEventWindow, isOncePerGame, newGame, nextEventHistory, step } from "../rules";
import { drawEvent, recentEventLimit } from "../rules/events";
import type { GameState } from "../rules";
import { beginWeek } from "../rules/week";
import { fresh, me, patch } from "./helpers";

// Cartas de escolha com janela de semanas (as opções sociais do bairro) e os pesos do jornal.

const WINDOWS: Readonly<Record<string, readonly [number, number]>> = {
  rifa_seu_manoel: [1, 6],
  mudanca_vizinho: [1, 8],
  pagode_terraco: [2, 10],
  cartao_aniversario_firma: [3, 9],
  mutirao_calcada: [4, 11],
  jogo_bairro: [5, 12],
  quermesse_igreja: [7, 12],
  formatura_primo: [8, 12],
};
const windowed = eventDefs.filter((event) => event.weeks);

describe("cartas sociais com janela", () => {
  it("as 8 cartas carregam com a janela pedida, peso fixo e duas opções", () => {
    expect(Object.fromEntries(windowed.map((event) => [event.id, event.weeks]))).toEqual(WINDOWS);
    for (const event of windowed) {
      expect(event.weight, event.id).toBeGreaterThan(0);
      expect(event.options, event.id).toHaveLength(2);
      expect(event.source).toBe("provisional");
    }
  });

  it("social só na opção marcada: a 1ª é social e devolve Felicidade; a 2ª não é social", () => {
    for (const event of windowed) {
      const [party, other] = event.options;
      expect(party.social, event.id).toBe(true);
      expect(party.effects?.happiness ?? 0, event.id).toBeGreaterThan(0);
      expect((party.hours ?? 0) < 0 || (party.money ?? 0) < 0, event.id).toBe(true);
      expect(other.social, event.id).toBeUndefined();
    }
  });

  it("opções sociais: pelo menos 12, em pelo menos 8 das 12 semanas; cada semana com 2 ou mais cartas da janela", () => {
    const social = eventDefs.flatMap((event) => event.options.filter((option) => option.social));
    expect(social.length).toBeGreaterThanOrEqual(12);
    for (let week = 1; week <= balance.weeks; week++) {
      expect(windowed.filter((event) => inEventWindow(event, week)).length, `semana ${week}`).toBeGreaterThanOrEqual(2);
    }
    const weeksWithSocial = Array.from({ length: balance.weeks }, (_, k) => k + 1).filter((week) =>
      eventDefs.some((event) => inEventWindow(event, week) && event.options.some((option) => option.social)),
    );
    expect(weeksWithSocial.length).toBeGreaterThanOrEqual(8);
  });

  it("o sorteio respeita a janela", () => {
    for (let week = 1; week <= balance.weeks; week++) {
      for (let seed = 1; seed <= 400; seed++) {
        const id = drawEvent(seed * 7919, [], 100, week).id;
        expect(inEventWindow(eventById(id)!, week), `${id} na semana ${week}`).toBe(true);
      }
    }
  });

  it("carta com janela não se repete na partida; as outras guardam só as 4 mais recentes", () => {
    expect(isOncePerGame("rifa_seu_manoel")).toBe(true);
    expect(isOncePerGame("gripe")).toBe(false);
    let history: readonly string[] = [];
    for (const id of ["rifa_seu_manoel", "gripe", "dia_bonito", "palestra_gratis", "jogo_bairro", "checkup_gratis", "livro_emprestado"]) history = nextEventHistory(history, id);
    expect(history).toEqual(["rifa_seu_manoel", "dia_bonito", "palestra_gratis", "jogo_bairro", "checkup_gratis", "livro_emprestado"]);
    expect(history.filter((id) => !isOncePerGame(id))).toHaveLength(recentEventLimit);
    // fora do histórico, a carta já sorteada não volta
    for (let seed = 1; seed <= 400; seed++) expect(["rifa_seu_manoel", "jogo_bairro"]).not.toContain(drawEvent(seed * 104729, history, 100, 5).id);
  });

  it("numa partida inteira, nenhum jogador vê a mesma carta com janela duas vezes", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const start = newGame(seed);
      const seen = start.players.map((player) => [player.pendingEvent!]);
      let state: GameState = { ...start, players: start.players.map((player) => ({ ...player, pendingEvent: null })) };
      for (let week = 2; week <= balance.weeks; week++) {
        state = beginWeek(state, week).state;
        state.players.forEach((player, k) => seen[k].push(player.pendingEvent!));
        state = { ...state, players: state.players.map((player) => ({ ...player, pendingEvent: null })) };
      }
      for (const cards of seen) {
        const once = cards.filter((id) => isOncePerGame(id));
        expect(new Set(once).size).toBe(once.length);
      }
    }
  });

  it("Formatura do primo: a opção social dá uma refeição da semana", () => {
    const state = patch(fresh(1), { pendingEvent: "formatura_primo", mealsThisWeek: 0 });
    const party = eventById("formatura_primo")!.options.findIndex((option) => option.social);
    const after = me(step(state, { type: "ChooseEvent", eventId: "formatura_primo", optionIndex: party }).state);
    expect(after.mealsThisWeek).toBe(1);
    expect(after.role.progress.social).toBe(me(state).role.progress.social + 1);
  });

  it("os pesos das cartas sem janela seguem somando 100", () => {
    expect(eventsData.events.filter((event) => !("weeks" in event)).reduce((sum, event) => sum + ("weight" in event ? (event.weight as number) : 0), 0)).toBe(100);
  });
});

describe("jornal: pesos", () => {
  it("as 9 manchetes repartem o peso na mesma proporção de antes (10 → 11, 6 → 7) e o peso de semana sem notícia fica", () => {
    expect(newspaper.noNewsWeight).toBe(30);
    expect(newspaper.headlines).toHaveLength(9);
    expect(newspaper.headlines.map((headline) => headline.weight).sort((a, b) => a - b)).toEqual([7, 7, 11, 11, 11, 11, 11, 11, 11]);
  });
});

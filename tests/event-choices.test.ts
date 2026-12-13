import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import {
  botChoose, botChooseWeighted, drawRisk, eventById, inspectSession, legalActions, optionBlocker, previewOption, seatsOfKinds, setupSession, startSession, stepRaw, viewFor,
} from "../rules";
import type { Action, EventOption, GameEvent, GameState, PlayerState } from "../rules";
import { describeEvent, optionLabels, optionOdds } from "../viewkit/describe";
import { fresh, me, patch } from "./helpers";

// Eventos que deixaram de ser perda forçada ou opção única: cada um tem de 2 a 3 opções e cada opção troca algo diferente.
const CHOICE_EVENTS = [
  "assalto", "conta_esquecida", "celular_quebrado", "carteira_perdida", "noite_mal_dormida", "prazo_apertado", "dinheiro_devolvido", "sorteio_premiado",
] as const;

const def = (id: string) => eventById(id)!;
// `stepRaw`: sem o encerramento automático da semana cheia, para olhar o estado logo depois da escolha.
const choose = (state: GameState, eventId: string, optionIndex: number) => stepRaw(state, { type: "ChooseEvent", eventId, optionIndex });
const chosen = (events: readonly GameEvent[]) => {
  const event = events[0];
  if (event?.type !== "EventChosen") throw new Error(`esperava EventChosen, veio ${event?.type}`);
  return event;
};

// Mãos e atributos variados: sem dinheiro, pouco, médio, perto do teto do assalto e acima dele; atributos perto dos limites.
const players: readonly Partial<PlayerState>[] = [
  { cash: 0, hours: 30 },
  { cash: 37, hours: 30, happiness: 98, stress: 97 },
  { cash: 120, hours: 30, health: 3, stress: 2 },
  { cash: 333, hours: 2, happiness: 75, health: 80 },
  { cash: 900, hours: 30 },
];

describe("eventos com escolha", () => {
  it.each(CHOICE_EVENTS)("%s tem 2 ou 3 opções, de nomes distintos, sem depender de contatos", (id) => {
    const options = def(id).options;
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.length).toBeLessThanOrEqual(3);
    expect(new Set(options.map((option) => option.label)).size).toBe(options.length);
    for (const option of options) expect(option.label.toLowerCase()).not.toMatch(/contato/);
  });

  it("vizinho barulhento e gripe ficam como estavam", () => {
    expect(def("vizinho_barulhento").options).toEqual([
      { label: "Reclamar", hours: -2, effects: { stress: 3 } },
      { label: "Ignorar", effects: { health: -4, stress: 4 } },
      { label: "Tampões", money: -10 },
    ]);
    expect(def("gripe").options).toEqual([
      { label: "Ficar em casa", hours: -6, effects: { health: -2 } },
      { label: "Trabalhar assim", effects: { health: -8, stress: 4 } },
      { label: "Remédio", money: -15, effects: { health: -3 } },
    ]);
  });

  it("nenhuma opção domina outra do mesmo evento (cada uma é melhor em alguma coisa), salvo a exceção medida", () => {
    // Custos de uma opção (quanto menor, melhor): horas gastas, dinheiro perdido em média, Saúde e Felicidade perdidas,
    // Estresse ganho e o risco (a diferença entre o melhor e o pior desfecho em dinheiro).
    const costs = (option: EventOption) => {
      const preview = previewOption({ ...me(fresh(1)), cash: 200, health: 50, happiness: 50, stress: 50 }, option);
      const mean = (pick: (deltas: (typeof preview.outcomes)[number]["deltas"]) => number) =>
        preview.outcomes.reduce((sum, entry) => sum + entry.chance * pick(entry.deltas), 0) / 100;
      const moneys = preview.outcomes.map((entry) => entry.deltas.money);
      return [preview.hours, -mean((d) => d.money), -mean((d) => d.health), -mean((d) => d.happiness), mean((d) => d.stress), Math.max(...moneys) - Math.min(...moneys)];
    };
    const found: string[] = [];
    for (const id of CHOICE_EVENTS) {
      const options = def(id).options;
      const all = options.map(costs);
      all.forEach((a, i) => all.forEach((b, j) => {
        if (i !== j && a.every((value, k) => value <= b[k]) && a.some((value, k) => value < b[k])) found.push(`${options[i].label} > ${options[j].label}`);
      }));
    }
    // Com a mão a partir de $35, pagar a multa custa menos e não dá Estresse; deixar para depois só compensa com menos de $35.
    expect(found).toEqual(["Pagar com multa > Deixar para depois"]);
  });

  it("a prévia de cada opção é o efeito que a escolha aplica (horas, dinheiro e atributos)", () => {
    for (const id of CHOICE_EVENTS) {
      def(id).options.forEach((option, index) => {
        for (const fields of players) {
          for (const seed of [1, 7, 99]) {
            const state = patch(fresh(seed), { ...fields, pendingEvent: id });
            const actor = me(state);
            if (optionBlocker(actor, option)) continue;
            const result = choose(state, id, index);
            const event = chosen(result.events);
            const preview = previewOption(actor, option);
            expect(event.hours).toBe(preview.hours);
            expect(me(result.state).hours).toBe(actor.hours - preview.hours);
            const outcome = option.risk ? preview.outcomes.find((entry) => entry.lucky === event.lucky) : preview.outcomes[0];
            expect(event.deltas).toEqual(outcome?.deltas);
            expect(me(result.state).cash).toBe(actor.cash + event.deltas.money);
            expect(preview.outcomes.reduce((sum, entry) => sum + entry.chance, 0)).toBe(100);
          }
        }
      });
    }
  });

  it("o sorteio usa o gerador do jogo: mesma semente, mesmo desfecho; o estado do gerador avança um passo", () => {
    for (const [id, index] of [["assalto", 1], ["assalto", 2], ["carteira_perdida", 1]] as const) {
      const option = def(id).options[index];
      const seen = new Set<boolean>();
      for (let seed = 1; seed <= 40; seed++) {
        const state = patch(fresh(seed), { pendingEvent: id, cash: 300 });
        const first = choose(state, id, index);
        const again = choose(state, id, index);
        expect(again).toEqual(first);
        const expected = drawRisk(state.rngState, option.risk!);
        expect(chosen(first.events).lucky).toBe(expected.lucky);
        expect(first.state.rngState).toBe(expected.rngState);
        seen.add(expected.lucky);
      }
      expect([...seen].sort()).toEqual([false, true]); // as duas faixas saem
    }
    // Opção sem sorteio não mexe no gerador e não marca o desfecho.
    const plain = patch(fresh(3), { pendingEvent: "assalto", cash: 300 });
    const surrendered = choose(plain, "assalto", 0);
    expect(surrendered.state.rngState).toBe(plain.rngState);
    expect(chosen(surrendered.events)).not.toHaveProperty("lucky");
  });

  it("assalto: entregar leva 40%, negociar leva 15% ou 60% (teto de $200) e correr arrisca 60% da mão", () => {
    const state = patch(fresh(1), { pendingEvent: "assalto", cash: 120, bank: 400, stress: 20 });
    const [give, haggle, run] = def("assalto").options.map((option) => previewOption(me(state), option));
    expect(give.outcomes).toMatchObject([{ chance: 100, deltas: { money: -48, stress: 6 } }]);
    expect(haggle.hours).toBe(1);
    expect(haggle.outcomes).toMatchObject([{ chance: 50, lucky: true, deltas: { money: -18 } }, { chance: 50, lucky: false, deltas: { money: -72 } }]);
    expect(def("assalto").options[2].hours).toBe(-3);
    expect(run).toMatchObject({ hours: 2, outcomes: [
      { chance: 70, lucky: true, deltas: { money: 0, stress: 5 } },
      { chance: 30, lucky: false, deltas: { money: -72, stress: 5 } },
    ] });
    const rich = previewOption({ ...me(state), cash: 1000 }, def("assalto").options[1]);
    expect(rich.outcomes.map((entry) => entry.deltas.money)).toEqual([-150, -200]);
    const richRun = previewOption({ ...me(state), cash: 1001 }, def("assalto").options[2]);
    expect(richRun.outcomes.map((entry) => entry.deltas.money)).toEqual([0, -600]);
    expect(me(choose(state, "assalto", 2).state).bank).toBe(400);
  });

  it.each([
    ["dinheiro_devolvido", 1, { money: 0, happiness: 6, stress: -3 }],
    ["sorteio_premiado", 1, { money: 30, happiness: 6, stress: 0 }],
    ["celular_quebrado", 0, { money: -30, happiness: 0, stress: 0 }],
    ["prazo_apertado", 2, { money: 0, happiness: -2, stress: 3 }],
    ["carteira_perdida", 2, { money: -15, happiness: 0, stress: 0 }],
  ] as const)("%s: a opção %i aplica os deltas de dinheiro, felicidade e estresse", (id, index, deltas) => {
    const state = patch(fresh(1), { pendingEvent: id, cash: 120, happiness: 50, stress: 20 });
    expect(chosen(choose(state, id, index).events).deltas).toMatchObject(deltas);
  });

  it("a prévia na tela mostra o valor real e, no sorteio, as duas faixas com a chance", () => {
    const actor = { ...me(fresh(1)), cash: 120 };
    const [give, haggle, run] = def("assalto").options;
    expect(optionLabels(give, actor)).toEqual(["−$48 (40% da mão, até $200)", "+6 Estresse"]);
    expect(optionLabels(haggle, actor)).toEqual(["perde parte da semana"]);
    expect(optionOdds(haggle, actor)).toEqual(["50%: −$18", "50%: −$72"]);
    expect(optionOdds(give, actor)).toEqual([]);
    expect(optionOdds(run)).toEqual(["70%: +5 Estresse", "30%: +5 Estresse, −60% da mão"]);
    const cameras = def("carteira_perdida").options[1];
    expect(optionOdds(cameras, actor)).toEqual(["50%: nada muda", "50%: −$25"]);
    // Sem jogador, os números da tabela.
    expect(optionOdds(haggle)).toEqual(["50%: −15% da mão (até $200)", "50%: −60% da mão (até $200)"]);
    expect(optionLabels(def("conta_esquecida").options[2])).toEqual(["até −$45", "+8 Estresse"]);
    expect(optionLabels(def("conta_esquecida").options[2], { ...actor, cash: 30 })).toEqual(["−$30 (até $45)", "+8 Estresse"]);
    expect(optionLabels(def("celular_quebrado").options[2], actor)).toEqual(["ganha um tempinho na semana", "−4 Felicidade", "+6 Estresse"]);
  });

  it("nenhum rótulo, faixa ou registro dos eventos mostra horas", () => {
    const hoursText = /\d\s*h\b/;
    const actor = { ...me(fresh(1)), cash: 120 };
    for (const id of CHOICE_EVENTS) {
      def(id).options.forEach((option, index) => {
        for (const text of [...optionLabels(option), ...optionLabels(option, actor), ...optionOdds(option), ...optionOdds(option, actor)]) expect(text, `${id}#${index}`).not.toMatch(hoursText);
        const state = patch(fresh(1), { pendingEvent: id, cash: 120 });
        if (optionBlocker(me(state), option)) return;
        const result = choose(state, id, index);
        expect(describeEvent(result.events[0], viewFor(result.state, 0))).not.toMatch(hoursText);
      });
    }
  });

  it("o resultado do sorteio aparece no registro do evento", () => {
    const texts = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const state = patch(fresh(seed), { pendingEvent: "carteira_perdida", cash: 100 });
      const result = choose(state, "carteira_perdida", 1);
      texts.add(describeEvent(result.events[0], viewFor(result.state, 0)));
    }
    expect([...texts].sort()).toEqual([
      "Carteira perdida: Pedir para a vizinha olhar as câmeras (perde parte da semana). Deu certo.",
      "Carteira perdida: Pedir para a vizinha olhar as câmeras (perde parte da semana, −$25). Não deu certo.",
    ]);
  });

  it("ficar sem celular devolve 1 h nesta semana (acima da semana cheia), e o jogo salvo com essa hora a mais continua válido", () => {
    const state = patch(fresh(1), { pendingEvent: "celular_quebrado", hours: balance.hoursPerWeek });
    const result = choose(state, "celular_quebrado", 2);
    expect(me(result.state).hours).toBe(balance.hoursPerWeek + 1);
    expect(describeEvent(result.events[0], viewFor(result.state, 0))).toContain("ganha um tempinho na semana");
    const session = startSession(setupSession(seatsOfKinds(["human", "bot", "bot", "bot"]), 11)).session;
    const game = session.game!;
    const extra = { ...session, game: { ...game, players: game.players.map((player, seat) => (seat === 0 ? { ...player, hours: balance.hoursPerWeek + 1 } : player)) } };
    expect(inspectSession(extra as unknown as Record<string, unknown>)).toEqual([]);
  });

  it("conta esquecida: deixar para depois cobra a multa agora (até o que há na mão), sem nada para a semana seguinte", () => {
    const state = patch(fresh(1), { pendingEvent: "conta_esquecida", cash: 100 });
    const later = choose(state, "conta_esquecida", 2);
    expect(chosen(later.events).deltas).toMatchObject({ money: -45, stress: 8 });
    const broke = patch(fresh(1), { pendingEvent: "conta_esquecida", cash: 0 });
    expect(legalActions(broke)).toEqual([{ type: "ChooseEvent", eventId: "conta_esquecida", optionIndex: 2 }]);
    // O jogador depois da escolha só difere nos campos que a escolha mexe.
    const before = me(state);
    const after = me(later.state);
    const changed = Object.keys(after).filter((key) => JSON.stringify(after[key as keyof PlayerState]) !== JSON.stringify(before[key as keyof PlayerState]));
    expect(changed.sort()).toEqual(["cash", "pendingEvent", "stress"]);
  });

  it("carteira: as câmeras ficam indisponíveis sem os $25 do pior caso em mão", () => {
    const short = patch(fresh(1), { pendingEvent: "carteira_perdida", cash: 24 });
    expect(optionBlocker(me(short), def("carteira_perdida").options[1])).toBe("insufficient_money");
    expect(optionBlocker({ ...me(short), cash: 25 }, def("carteira_perdida").options[1])).toBeNull();
  });

  it("o bot escolhe pela média do sorteio, sem espiar o gerador", () => {
    for (const profile of ["bot_grana", "bot_estudo", "bot_zen"]) {
      const picks = new Set<string>();
      for (let rng = 1; rng <= 30; rng++) {
        const base = patch(fresh(1), { pendingEvent: "assalto", cash: 250 });
        const state = { ...base, rngState: (rng * 2_654_435_761) >>> 0 };
        const action: Action = botChoose(state, profile).action;
        expect(action.type).toBe("ChooseEvent");
        picks.add(JSON.stringify(action));
      }
      expect(picks.size).toBe(1);
    }
  });

  it("o bot desconta do evento o salário das horas gastas, incluindo a promoção", () => {
    const eventId = "prazo_apertado";
    const opening = fresh(1);
    const state = patch(opening, {
      pendingEvent: eventId, job: null,
      role: { ...me(opening).role, id: "concurseiro", offer: ["concurseiro", "agitador"] },
    });
    const weights = { money: 1, health: 0, education: 0, happiness: 0, stress: 0 };
    const employed = patch(state, { job: { jobId: "atendente", xp: 0, promoted: false } });
    const promoted = patch(state, { job: { jobId: "atendente", xp: 6, promoted: true } });
    // Hora extra paga $20 por duas horas. Compensa a $9/h, mas não a $11/h.
    for (const actorState of [state, employed]) {
      expect(botChooseWeighted(actorState, weights).action).toEqual({ type: "ChooseEvent", eventId, optionIndex: 0 });
    }
    expect(botChooseWeighted(promoted, weights).action).toEqual({ type: "ChooseEvent", eventId, optionIndex: 2 });
  });
});

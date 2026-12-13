import { expect, it } from "vitest";
import {
  act, actionPreview, configureWeeks, decodeSave, durationOptions, encodeSave, findOffer, legalActions, moneyOf, newGame,
  objectiveDefs, offerPrice, previewWeekEnd, rentOf, saveInfo, scoreMoneyCap, scoreOf, setupSession, startSession, viewFor,
} from "../rules";
import { objectiveMet } from "../rules/objectives";
import { closeWeek } from "../rules/week";
import { housing, patch } from "./helpers";
import legacy from "./fixtures/saves/v14-solo.json";

it("oferece as cinco durações, aceita só as opções e encerra na semana escolhida", () => {
  expect(durationOptions).toEqual([12, 24, 36, 48, 60]);
  const setup = setupSession();
  expect(configureWeeks(setup, 25)).toBe(setup);
  expect(() => newGame(1, undefined, 25)).toThrow();
  for (const weeks of durationOptions) {
    let game = newGame(7, undefined, weeks);
    while (game.week < weeks) {
      expect(game.phase).toBe("playing");
      expect(viewFor(game, game.turn).lastChance).toBeNull();
      game = closeWeek(game).state;
    }
    expect(viewFor(game, game.turn).lastChance?.week).toBe(weeks);
    expect(closeWeek(game).state).toMatchObject({ week: weeks, phase: "ended" });
  }
});

it("checa o objetivo ao fechar o capítulo e revela o seguinte quatro semanas depois", () => {
  let game = newGame(7, undefined, 24);
  for (let week = 1; week < 12; week++) game = closeWeek(game).state;
  game = patch(game, { education: 100, objective: { ...game.players[0].objective, id: "sage" } }, 0);
  const next = closeWeek(game).state;
  const player = next.players[0];
  expect(next.week).toBe(13);
  expect(next.lastSummary?.week).toBe(12);
  expect(player.objective).toMatchObject({ revealed: false, done: false, chapter: { completed: 1, startMoney: moneyOf(player) } });
  expect(scoreOf(player, next.weeks).breakdown.missions).toBe(20);
  expect(new Set(next.players.map((p) => p.objective.id)).size).toBe(3);
  expect(viewFor(next, 0).objective).toBeNull();
  const revealed = closeWeek(closeWeek(closeWeek(next).state).state).state;
  expect(viewFor(revealed, 0).objective?.id).toBe(revealed.players[0].objective.id);

  const threshold = objectiveDefs.saver.threshold;
  const saver = { ...player, bank: 0, debt: 0, cash: threshold + 10, objective: { ...player.objective, id: "saver" as const, chapter: { completed: 1, startMoney: 20 } } };
  expect(objectiveMet(saver)).toBe(false);
  expect(objectiveMet({ ...saver, cash: threshold + 20 })).toBe(true);
});

it("reajusta apenas comida e aluguel conforme a semana e usa o mesmo valor na prévia e na cobrança", () => {
  const game = newGame(7, undefined, 60);
  const food = findOffer("mercado", "buy_food")!;
  expect(food).toBeDefined();
  const baseFood = offerPrice(food);
  const baseRent = rentOf("cheap");
  expect(offerPrice(food, undefined, null, 13)).toBe(Math.floor(baseFood * 1.1));
  expect(offerPrice(food, undefined, null, 49)).toBe(Math.floor(baseFood * 1.4));
  const payer = { ...game.players[0], cash: 900, housing: housing("cheap", 1) };
  expect(previewWeekEnd(payer, 16).rentDue).toBe(Math.floor(baseRent * 1.1));
  const due = closeWeek({ ...game, week: 16, players: [payer, ...game.players.slice(1)] }).state;
  expect(due.lastSummary?.players[0].maintenance.rentPaid).toBe(previewWeekEnd(payer, 16).rentDue);
  expect(actionPreview(payer, "normal", food, { week: 49 }).price).toBe(offerPrice(food, undefined, null, 49));
  expect(scoreMoneyCap(60)).toBe(scoreMoneyCap(12) * 5);
  expect(scoreOf({ ...payer, cash: 9999 }, 60).breakdown.money).toBe(scoreOf({ ...payer, cash: 9999 }, 12).breakdown.money * 5);
});

it("abre o save v14 como partida de 12 semanas e preserva os dados gravados", () => {
  const loaded = decodeSave(JSON.stringify(legacy));
  if (!loaded.ok) throw new Error(loaded.refusal);
  expect(loaded).toMatchObject({ from: 14, name: legacy.name, contentChanged: false, skipLeftover: true });
  expect(loaded.session).toEqual(legacy.session);
  expect(saveInfo(loaded.session).weeks).toBe(12);
});

it("preserva o capítulo em saves solo, inclusive no resultado final", () => {
  let { session } = startSession(configureWeeks(setupSession(undefined, 923), 24));
  function advance() {
    const action = legalActions(session.game!)[0];
    const next = act(session, action.type === "ChooseEvent" || action.type === "ChooseRole" || action.type === "ResolveFine" ? action : { type: "EndWeek" }).session;
    expect(next).not.toBe(session);
    session = next;
  }

  while (session.game!.week < 14) advance();
  const text = encodeSave(session, 13)!;
  const opened = decodeSave(text);
  expect(opened).toMatchObject({ ok: true, session, seenWeek: 13 });
  const invalid = JSON.parse(text);
  delete invalid.session.game.players[0].objective.chapter;
  expect(decodeSave(JSON.stringify(invalid))).toMatchObject({ ok: false, refusal: "corrupt" });
  if (!opened.ok) throw new Error(opened.refusal);
  session = opened.session;

  while (session.game!.phase === "playing") advance();
  expect(session.game!.result?.ranking.every((row) => row.objectivesDone !== undefined)).toBe(true);
  expect(decodeSave(encodeSave(session, 24)!)).toMatchObject({ ok: true, session, seenWeek: 24 });
});

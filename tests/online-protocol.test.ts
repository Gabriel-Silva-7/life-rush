import { describe, expect, it } from "vitest";
import { autoProfile, currentContentVersion, legalActions, newGame, runBots, stepBot } from "../rules";
import type { Action, GameState } from "../rules";
import { decodeClientMessage, normalizeName, parseAction, parseClientMessage, parseNameRequest, PROTOCOL_VERSION, roomReduce } from "../rules/online";
import { lobbyWith, memberId } from "./online-harness";

// Protocolo da sala: ida e volta pelo validador e fuzz de mensagens
// inválidas, que dão `bad_message` sem derrubar a sala.

const v = PROTOCOL_VERSION;
const humans = (count: number) =>
  ["bot_grana", "bot_zen", "bot_estudo", "bot_grana"].map((profile, index) => (index < count ? { name: `Gente ${index}`, kind: "human" as const, profile: null } : { name: `Bot ${index}`, kind: "bot" as const, profile }));

/** Ações legais de muitos momentos de uma partida (todas as formas que o cliente manda). */
function sampleActions(): Action[] {
  const seen = new Map<string, Action>();
  let state: GameState = runBots(newGame(17, humans(2))).state;
  for (let n = 0; n < 4000 && state.phase === "playing"; n++) {
    for (const action of legalActions(state)) seen.set(JSON.stringify(action), action);
    state = stepBot(state, state.players[state.turn].kind === "bot" ? undefined : autoProfile).state;
  }
  seen.set("prank", { type: "Prank", effect: "fechar_lugar", target: 3, placeId: "home" });
  seen.set("rent", { type: "CloseRentNotice" });
  seen.set("dismiss", { type: "DismissPranks" });
  return [...seen.values()];
}

describe("ida e volta pelo validador", () => {
  const actions = sampleActions();

  it("toda ação legal passa igual pelo JSON e pelo validador; o by vindo do cliente é descartado", () => {
    expect(new Set(actions.map((action) => action.type)).size).toBeGreaterThanOrEqual(8);
    for (const action of actions) {
      const parsed = decodeClientMessage(JSON.stringify({ v, type: "act", id: "abc", action: { ...action, by: 2 } }));
      expect(parsed).toEqual({ ok: true, message: { v, type: "act", id: "abc", action } });
    }
  });

  it("cada mensagem do cliente", () => {
    const messages = [
      { v, type: "hello", contentVersion: currentContentVersion() },
      { v, type: "ready" },
      { v, type: "again" },
      { v, type: "start" },
      { v, type: "leave" },
      { v, type: "kick", member: 3 },
      { v, type: "options", clock: "off" },
    ];
    for (const message of messages) expect(decodeClientMessage(JSON.stringify(message))).toEqual({ ok: true, message });
  });

  it("nomes: NFKC, sem controle, aparados, até 16", () => {
    expect(normalizeName("  \uff2a\uff4f\u00e3\uff4f\u200b  da\tSilva\n ")).toBe("Jo\u00e3o da Silva");
    expect(parseNameRequest({ name: " Ana " })).toEqual({ ok: true, name: "Ana" });
    expect(parseNameRequest({ name: "\u0000 " })).toEqual({ ok: false, error: "empty_name" });
    expect(parseNameRequest({ name: "x".repeat(17) })).toEqual({ ok: false, error: "name_too_long" });
    expect(parseNameRequest({ name: "Ana", admin: true })).toEqual({ ok: false, error: "bad_message" });
  });
});

describe("fuzz de mensagens inválidas", () => {
  const act = (action: unknown) => ({ v, type: "act", id: "1", action });
  const invalid: unknown[] = [
    null,
    42,
    "act",
    [],
    {},
    { type: "ready" },
    { v: "1", type: "ready" },
    { v, type: "dance" },
    { v, type: "ready", extra: true },
    { v, type: "kick", member: 4 },
    { v, type: "kick", member: -1 },
    { v, type: "kick", member: 1.5 },
    { v, type: "options", clock: "slow" },
    { v, type: "hello", contentVersion: { balance: 1 } },
    { v, type: "hello", contentVersion: { ...currentContentVersion(), extra: 1 } },
    { v, type: "act", id: "", action: { type: "EndWeek" } },
    { v, type: "act", id: "x".repeat(33), action: { type: "EndWeek" } },
    { v, type: "act", id: 7, action: { type: "EndWeek" } },
    { v, type: "act", action: { type: "EndWeek" } },
    act(null),
    act({ type: "Cheat" }),
    act({ type: "EndWeek", money: 1000 }),
    act({ type: "EndWeek", by: 9 }),
    act({ type: "Walk" }),
    act({ type: "Walk", to: "x".repeat(33) }),
    act({ type: "Walk", to: "home", mode: "plane" }),
    act({ type: "Walk", to: "home", pay: "card" }),
    act({ type: "DoAction", placeId: "home" }),
    act({ type: "DoAction", placeId: "home", actionId: "x", params: { jobId: 3 } }),
    act({ type: "DoAction", placeId: "home", actionId: "x", params: { jobId: "a", b: 1 } }),
    act({ type: "ChooseEvent", eventId: "e", optionIndex: -1 }),
    act({ type: "ChooseEvent", eventId: "e", optionIndex: "0" }),
    act({ type: "Bank", op: "steal", amount: 10 }),
    act({ type: "Bank", op: "deposit", amount: 0 }),
    act({ type: "Bank", op: "deposit", amount: 1.5 }),
    act({ type: "Bank", op: "deposit", amount: 1e12 }),
    act({ type: "Prank", effect: "x", target: 4 }),
    act({ type: "Prank", effect: "x", target: -1 }),
    act({ type: "ResolveFine", pay: "yes" }),
    act({ type: "ChooseRole", roleId: 3 }),
  ];

  it("cada uma dá bad_message", () => {
    for (const raw of invalid) expect(parseClientMessage(raw)).toEqual({ ok: false, error: "bad_message" });
    expect(decodeClientMessage("{")).toEqual({ ok: false, error: "bad_message" });
    expect(decodeClientMessage(JSON.stringify({ v, type: "ready", pad: "x".repeat(5000) }))).toEqual({ ok: false, error: "bad_message" });
    expect(decodeClientMessage('{"v":' + v + ',"type":"ready","__proto__":{"x":1}}')).toEqual({ ok: false, error: "bad_message" });
    expect(parseClientMessage({ v: v + 1, type: "ready" })).toEqual({ ok: false, error: "outdated" });
    expect(parseAction({ type: "EndWeek", by: 3 })).toEqual({ type: "EndWeek" });
  });

  it("mutações aleatórias de mensagens válidas nunca derrubam a sala nem mudam o jogo sem aceitar", () => {
    let { room } = lobbyWith(2, 1_234_567_891);
    room = roomReduce(room, { type: "message", member: memberId(0), text: JSON.stringify({ v, type: "start" }) }, 0).room!;
    const valid = JSON.stringify(act({ type: "Walk", to: "home", mode: "bus", pay: "cash" }));
    let seed = 99;
    const next = () => (seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0);
    for (let n = 0; n < 2000; n++) {
      const chars = [...valid];
      for (let k = 0; k < 1 + (next() % 4); k++) chars[next() % chars.length] = String.fromCharCode(32 + (next() % 95));
      const text = chars.join("");
      for (const member of [memberId(0), memberId(1)]) {
        const result = roomReduce(room, { type: "message", member, text }, 0);
        expect(result.room).not.toBeNull();
        if (result.room!.game !== room.game) expect(result.outbox[0].message.type).toBe("accepted");
        expect(result.outbox.length).toBeGreaterThan(0);
      }
    }
  });
});

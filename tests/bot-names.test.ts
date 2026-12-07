import { describe, expect, it } from "vitest";
import names from "../content/names.json";
import {
  assignBots, backToSetup, botNamePool, botSlots, botStyle, decodeSave, defaultSeats, encodeSave, nameBots, screenOf, seatsOfKinds, setupSession, soloSeats, startSession,
} from "../rules";
import type { Seats } from "../rules";
import v2 from "./fixtures/saves/v2-meio-da-semana.json";

// Nomes dos bots: sorteados da lista de `content/names.json` com a semente da partida, sem repetir e sem colidir com humanos.

const legacy = ["Bot Grana", "Bot Zen", "Bot Estudo"];
const key = (name: string) => name.toLocaleLowerCase("pt-BR");
const botNamesOf = (seats: Seats) => seats.filter((seat) => seat.kind === "bot").map((seat) => seat.name);
const kinds = (humans: readonly number[]) => [0, 1, 2, 3].map((slot) => (humans.includes(slot) ? "human" : "bot") as "human" | "bot");

describe("lista de nomes", () => {
  it("tem uns 40 primeiros nomes, sem repetição, sem números e dentro do limite do campo", () => {
    expect(names.names.length).toBeGreaterThanOrEqual(36);
    expect(new Set(names.names.map(key)).size).toBe(names.names.length);
    for (const name of names.names) {
      expect(name).toMatch(/^\p{L}+$/u);
      expect(name.length).toBeLessThanOrEqual(16);
    }
  });

  it("cada perfil tem uma dica de estilo em texto de jogador, sem o id do perfil", () => {
    expect(botStyle("bot_grana")).toBe("Joga pelo dinheiro");
    expect(botStyle("bot_zen")).toBe("Joga com calma");
    expect(botStyle("bot_estudo")).toBe("Joga pelos estudos");
    for (const profile of ["bot_grana", "bot_zen", "bot_estudo"]) expect(botStyle(profile)).not.toMatch(/perfil|bot_/);
  });
});

describe("sorteio dos nomes", () => {
  it("é determinístico pela semente: a mesma semente dá os mesmos nomes", () => {
    for (const seed of [0, 1, 7, 20260306, 4_294_967_295]) expect(botNamesOf(defaultSeats(seed))).toEqual(botNamesOf(defaultSeats(seed)));
    expect(botNamesOf(setupSession(undefined, 42).seats)).toEqual(botNamesOf(defaultSeats(42)));
  });

  it("sementes diferentes variam os nomes", () => {
    const seen = new Set(Array.from({ length: 30 }, (_, seed) => botNamesOf(defaultSeats(seed)).join("|")));
    expect(seen.size).toBeGreaterThan(20);
    const all = new Set(Array.from({ length: 200 }, (_, seed) => botNamesOf(defaultSeats(seed))).flat());
    expect(all.size).toBeGreaterThan(30);
  });

  it("nunca repete um nome na mesma partida e sempre usa a lista (nada de Bot Grana/Zen/Estudo)", () => {
    for (let seed = 0; seed < 300; seed++) {
      const bots = botNamesOf(defaultSeats(seed));
      expect(bots).toHaveLength(3);
      expect(new Set(bots.map(key)).size).toBe(3);
      for (const name of bots) {
        expect(botNamePool).toContain(name);
        expect(legacy).not.toContain(name);
      }
    }
  });

  it("nunca dá a um bot o nome de um humano da mesa", () => {
    for (let seed = 0; seed < 200; seed++) {
      const humans = botNamePool.slice(seed % 30, (seed % 30) + 2);
      const seats = seatsOfKinds(["human", "bot", "human", "bot"], [humans[0], undefined, humans[1].toUpperCase(), undefined], seed);
      for (const name of botNamesOf(seats)) expect(humans.map(key)).not.toContain(key(name));
    }
  });

  it("um humano que passa a ter o nome sorteado de um bot faz o bot receber outro nome livre", () => {
    const seats = defaultSeats(5);
    const taken = seats[2].name;
    const renamed = nameBots(seats.map((seat, slot) => (slot === 0 ? { ...seat, name: taken } : seat)), 5, { fillEmpty: false });
    expect(renamed[0].name).toBe(taken);
    expect(renamed[2].name).not.toBe(taken);
    expect(new Set(renamed.map((seat) => key(seat.name))).size).toBe(4);
    // os outros bots ficam como estavam
    expect(renamed[1].name).toBe(seats[1].name);
    expect(renamed[3].name).toBe(seats[3].name);
  });

  it("um nome digitado para o bot fica, e o campo vazio só é preenchido quando pedido", () => {
    const typed = seatsOfKinds(["human", "bot", "bot", "bot"], [undefined, "Rival"], 3);
    expect(typed[1].name).toBe("Rival");
    const empty = typed.map((seat, slot) => (slot === 2 ? { ...seat, name: "" } : seat));
    expect(nameBots(empty, 3, { fillEmpty: false })[2].name).toBe("");
    expect(botNamePool).toContain(nameBots(empty, 3)[2].name);
  });

  it("trocar um lugar de Humano para Bot sorteia um nome livre (e não mexe nos nomes dos outros bots)", () => {
    for (let seed = 0; seed < 100; seed++) {
      const before = seatsOfKinds(kinds([0, 1]), ["Ana", "Bruno"], seed);
      const after = assignBots(before.map((seat, slot) => (slot === 1 ? { kind: "bot", profile: null, name: "" } : seat)), seed);
      expect(after[1].kind).toBe("bot");
      expect(botNamePool).toContain(after[1].name);
      expect(key(after[1].name)).not.toBe("ana");
      expect(new Set(after.map((seat) => key(seat.name))).size).toBe(4);
      expect(after[2].name).toBe(before[2].name);
      expect(after[3].name).toBe(before[3].name);
      // o mesmo pedido com a mesma semente dá o mesmo nome
      expect(assignBots(before.map((seat, slot) => (slot === 1 ? { kind: "bot", profile: null, name: "" } : seat)), seed)[1].name).toBe(after[1].name);
    }
  });

  it("os perfis seguem a ordem dos bots e não mudam com o nome", () => {
    const seats = defaultSeats(9);
    expect(seats.map((seat) => seat.profile)).toEqual([null, "bot_grana", "bot_zen", "bot_estudo"]);
  });
});

describe("partida com nomes sorteados", () => {
  it("o nome sorteado na configuração é o nome do jogador na partida", () => {
    const setup = setupSession(undefined, 11);
    const started = startSession(setup).session;
    expect(started.game!.players.map((player) => player.name)).toEqual(setup.seats.map((seat) => seat.name));
  });

  it("os nomes não mexem no sorteio do jogo: com a mesma semente, a partida é a mesma com qualquer nome de bot", () => {
    const named = startSession(setupSession(defaultSeats(21), 21)).session.game!;
    const typed = startSession(setupSession(seatsOfKinds(kinds([0]), [undefined, "Xis", "Ypsilon", "Zeta"], 21), 21)).session.game!;
    expect(typed.rngState).toBe(named.rngState);
    expect(typed.players.map((player) => player.cash)).toEqual(named.players.map((player) => player.cash));
    expect(typed.players.map((player) => player.placeId)).toEqual(named.players.map((player) => player.placeId));
  });

  it("começar com os nomes antigos de bot (partida solo direta) dá nomes da lista", () => {
    const started = startSession(setupSession(soloSeats(), 4)).session;
    for (const player of started.game!.players.filter((p) => p.kind === "bot")) {
      expect(legacy).not.toContain(player.name);
      expect(botNamePool).toContain(player.name);
    }
    expect(started.game!.players[0].name).toBe("Você");
  });

  it("novo jogo sorteia de novo pela semente nova, mantendo nomes digitados", () => {
    const seats = seatsOfKinds(kinds([0]), [undefined, "Rival"], 1);
    const started = startSession(setupSession(seats, 1)).session;
    const next = backToSetup(started, 2);
    expect(next.seats[1].name).toBe("Rival");
    expect(botNamesOf(next.seats)).toEqual(botNamesOf(backToSetup(started, 2).seats));
    const seen = new Set(Array.from({ length: 20 }, (_, seed) => botNamesOf(backToSetup(started, seed).seats).slice(1).join("|")));
    expect(seen.size).toBeGreaterThan(10);
  });

  it("a tela de configuração recebe a semente (para sortear ao trocar de tipo)", () => {
    const screen = screenOf(setupSession(undefined, 77));
    expect(screen.kind === "setup" && screen.seed).toBe(77);
  });

  it("o resumo público aponta os lugares dos bots (para o selo \"bot\")", () => {
    expect(botSlots(seatsOfKinds(kinds([0, 2])))).toEqual([1, 3]);
  });
});

describe("partidas salvas", () => {
  it("o nome sorteado do bot fica salvo com a partida", () => {
    const started = startSession(setupSession(undefined, 13)).session;
    const text = encodeSave(started, 0)!;
    const opened = decodeSave(text);
    if (!opened.ok) throw new Error(opened.refusal);
    expect(opened.session.seats.map((seat) => seat.name)).toEqual(started.seats.map((seat) => seat.name));
    expect(opened.session.game!.players.map((player) => player.name)).toEqual(started.game!.players.map((player) => player.name));
  });

  it("uma partida salva antiga com Bot Grana/Zen/Estudo abre com os nomes antigos, sem renomear", () => {
    const opened = decodeSave(JSON.stringify(v2));
    if (!opened.ok) throw new Error(opened.refusal);
    expect(opened.session.seats.map((seat) => seat.name)).toEqual(["Jogador 1", ...legacy]);
    expect(opened.session.game!.players.map((player) => player.name)).toEqual(["Jogador 1", ...legacy]);
    expect(opened.session.seats.map((seat) => seat.profile)).toEqual([null, "bot_grana", "bot_zen", "bot_estudo"]);
  });
});

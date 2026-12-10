import { afterEach, describe, expect, it } from "vitest";
import { botChoose, viewFor } from "../../rules/index.js";
import type { Action, PlayerState } from "../../rules/index.js";
import { roomReduce } from "../../rules/online/index.js";
import type { ReduceResult, Room, RoomInput, ServerMessage } from "../../rules/online/index.js";
import { LiveClient, msg, startLive } from "./live-helpers.js";
import type { LiveHarness } from "./live-helpers.js";
import type { HubHooks } from "../src/live/hub.js";

// Partidas inteiras pela rede: 2 a 4 clientes WebSocket reais jogam até o resultado. Cada um só pode receber o
// que o núcleo da sala (rules/online) endereçou a ele, e nada que é segredo de outro humano.
//
// Varredura de segredos: o núcleo da sala é envolvido para PLANTAR, antes de cada entrada, valores únicos (sentinelas)
// no dinheiro e no banco de cada humano: lugar j tem `(10+j) milhões` em mãos e `(20+j) milhões` no banco. Uma ação
// muda esses valores em bem menos de meio milhão, então qualquer número a menos de meio milhão do sentinela de OUTRO
// humano, em qualquer quadro que sai pelo socket, é um vazamento. Os próprios sentinelas TÊM de aparecer (a varredura
// enxerga o que plantou). A semente fixa (LIVE_TEST_SEED, 10 dígitos) também nunca pode sair.

const SEED = 3_141_592_653;
const cashOf = (seat: number) => (10 + seat) * 1_000_000 + 7;
const bankOf = (seat: number) => (20 + seat) * 1_000_000 + 7;
const NEAR = 500_000;

function plant(room: Room | null): Room | null {
  if (!room?.game || !room.seats || room.phase !== "playing") return room;
  const players = room.game.players.map((player, index): PlayerState => (room.seats![index].kind === "human" ? { ...player, cash: cashOf(index), bank: bankOf(index) } : player));
  return { ...room, game: { ...room.game, players } };
}

/** Quadros (texto cru) que o núcleo endereçou a cada humano, na ordem. */
class Recorder {
  readonly byMember = new Map<string, string[]>();
  readonly reduce = (room: Room | null, input: RoomInput, now: number): ReduceResult => roomReduce(plant(room), input, now);
  readonly observe = (_code: string, _input: RoomInput, result: ReduceResult) => {
    for (const { to, message } of result.outbox) {
      const list = this.byMember.get(to) ?? [];
      list.push(JSON.stringify(message));
      this.byMember.set(to, list);
    }
  };
}

/** Todos os números de um quadro, com o caminho (`$.view.players.0.money`). */
function numbersOf(node: unknown, path = "$", out: { path: string; key: string; value: number }[] = []) {
  if (typeof node === "number") out.push({ path, key: path.slice(path.lastIndexOf(".") + 1), value: node });
  else if (node && typeof node === "object") for (const [key, child] of Object.entries(node)) numbersOf(child, `${path}.${key}`, out);
  return out;
}

/**
 * Varre um quadro que chegou ao lugar `seat`. Devolve se achou os próprios sentinelas. O único número público que deriva
 * do dinheiro é o total líquido (`money` = mão + banco − dívida, o do placar, que todos veem): ele
 * fica de fora, porque mão + banco perto de um sentinela é legítimo (quem gastou a mão mostra só o banco no total).
 */
function scan(text: string, seat: number, humans: readonly number[]): boolean {
  expect(text).not.toContain(String(SEED));
  expect(text).not.toContain("rngState");
  expect(text).not.toContain('"seed"');
  let own = false;
  for (const { path, key, value } of numbersOf(JSON.parse(text))) {
    if (key === "money") continue;
    for (const other of humans) {
      const near = Math.abs(value - cashOf(other)) < NEAR || Math.abs(value - bankOf(other)) < NEAR;
      if (!near) continue;
      if (other === seat) own = true;
      else throw new Error(`Segredo do lugar ${other} (${value}) num quadro "${(JSON.parse(text) as ServerMessage).type}" para o lugar ${seat}, em ${path}`);
    }
  }
  return own;
}

let h: LiveHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function lobby(humans: number, recorder?: Recorder, hooks: HubHooks = {}) {
  // O cliente de teste joga na velocidade da máquina: a taxa por conexão sobe aqui (o limite tem teste próprio).
  h = await startLive({ LIVE_TEST_SEED: String(SEED), LIVE_MESSAGES_PER_SECOND: "100000", LIVE_MESSAGE_BURST: "100000" }, recorder ? { reduce: recorder.reduce, observe: recorder.observe } : hooks);
  const names = ["Ana", "Beto", "Caio", "Duda"];
  const clients = Array.from({ length: humans }, (_, index) => new LiveClient(h!, `203.0.113.${10 + index}`));
  const code = await clients[0].create(names[0]);
  for (let index = 1; index < humans; index++) expect((await clients[index].join(code, names[index])).status).toBe(200);
  for (const client of clients) {
    expect(await client.connect(code)).toBe(101);
    client.send(msg({ type: "hello", contentVersion: (h.hub!.peek(code)!).contentVersion }));
  }
  await clients.at(-1)!.next("lobby");
  return { code, clients };
}

/** Joga até o fim: o cliente da vez escolhe como um bot (sem relógio, para o tempo não interferir). */
async function play(code: string, clients: LiveClient[]): Promise<Room> {
  const hub = h!.hub!;
  clients[0].send(msg({ type: "options", clock: "off" }));
  clients[0].send(msg({ type: "start" }));
  await clients[0].next("game");
  let ids = 0;
  let turnActions = 0;
  let lastTurn = "";
  for (let guard = 0; guard < 20_000; guard++) {
    const room = hub.peek(code)!;
    if (room.phase !== "playing") return room;
    const game = room.game!;
    const turnKey = `${game.week}:${game.turn}`;
    if (turnKey !== lastTurn) {
      lastTurn = turnKey;
      turnActions = 0;
    }
    const memberIndex = room.members.findIndex((member) => member.seat === game.turn);
    expect(memberIndex).toBeGreaterThanOrEqual(0);
    const client = clients[memberIndex];
    const action: Action = turnActions++ > 40 ? { type: "EndWeek" } : botChoose(game, "bot_grana").action;
    const id = `a-${ids++}`;
    const from = client.inbox.length;
    client.send(msg({ type: "act", id, action }));
    const reply = await client.until(() => client.inbox.slice(from).find((message) => (message.type === "accepted" || message.type === "rejected") && message.id === id), 5000, `resposta de ${id}`);
    if (reply.type === "rejected" && turnActions > 40) throw new Error(`EndWeek recusado: ${reply.reason}`);
  }
  throw new Error("a partida não terminou");
}

describe("partida completa pela rede", () => {
  it("a varredura acusa um segredo de outro humano (e aceita o total público)", () => {
    const leak = JSON.stringify({ v: 1, type: "game", view: { players: [{ money: cashOf(1) + 3 }, { bank: bankOf(1) - 1234 }] } });
    expect(() => scan(leak, 0, [0, 1])).toThrow(/lugar 1.*\$\.view\.players\.1\.bank/);
    expect(scan(JSON.stringify({ view: { player: { cash: cashOf(0) - 40 } } }), 0, [0, 1])).toBe(true);
    expect(() => scan(JSON.stringify({ n: SEED }), 0, [0])).toThrow();
  });

  it.each([2, 3, 4])("%i jogadores: cada aparelho só recebe a própria visão, e nada secreto de outro humano", async (humans) => {
    const recorder = new Recorder();
    const { code, clients } = await lobby(humans, recorder);
    const room = await play(code, clients);
    expect(room.phase).toBe("ended");
    const hub = h!.hub!;
    const humanSeats = room.members.map((member) => member.seat!);
    expect(room.seats!.filter((seat) => seat.kind === "human")).toHaveLength(humans);

    for (const [index, client] of clients.entries()) {
      const member = room.members[index];
      const seat = member.seat!;
      // O socket entrega exatamente o que o núcleo endereçou a este humano: nem mais, nem menos, na mesma ordem.
      const expected = recorder.byMember.get(member.id)!;
      await client.until(() => client.raw.length >= expected.length, 10_000, "todos os quadros");
      expect(client.raw).toEqual(expected);
      // A última tela é a própria `viewFor` do fim da partida, com o resultado.
      const last = [...client.inbox].reverse().find((message): message is Extract<ServerMessage, { type: "game" }> => message.type === "game")!;
      expect(last.you).toBe(seat);
      expect(last.view).toEqual(viewFor(hub.peek(code)!.game!, seat));
      expect(last.view.result).toBeTruthy();
      // Varredura: nenhum quadro tem segredo de outro humano; os próprios sentinelas aparecem.
      let own = 0;
      for (const text of client.raw) if (scan(text, seat, humanSeats)) own++;
      expect(own).toBeGreaterThan(10);
    }
  }, 180_000);

  it("“Jogar de novo”: o anfitrião volta a sala ao saguão pela rede, com os mesmos lugares e uma semente do servidor", async () => {
    const inputs: RoomInput[] = [];
    const { code, clients } = await lobby(2, undefined, { observe: (_code, input) => inputs.push(input) });
    const room = await play(code, clients);
    expect(room.phase).toBe("ended");
    const hub = h!.hub!;
    const [ana, beto] = clients;
    // Só o anfitrião pede.
    const fromBeto = beto.inbox.length;
    beto.send(msg({ type: "again" }));
    expect((await beto.next("error", fromBeto)).code).toBe("not_host");
    const fromAna = ana.inbox.length;
    const fromBetoLobby = beto.inbox.length;
    ana.send(msg({ type: "again" }));
    const lobbyAna = await ana.next("lobby", fromAna);
    await beto.next("lobby", fromBetoLobby);
    expect(lobbyAna.lobby.members.map((member) => member.name)).toEqual(["Ana", "Beto"]);
    expect(hub.peek(code)!.phase).toBe("lobby");
    // A semente veio do transporte (aqui, a de teste) e não saiu para ninguém.
    const again = inputs.find((input) => input.type === "message" && input.text.includes('"again"') && input.member === hub.peek(code)!.members[0].id);
    expect(again?.type === "message" && again.seed).toBe(SEED);
    expect(beto.raw.concat(ana.raw).some((text) => text.includes(`"seed"`))).toBe(false);
    // Os cookies continuam valendo e a partida seguinte começa.
    expect((await beto.http("GET", `/api/rooms/${code}`)).json.member).toBe(true);
    const before = beto.inbox.length;
    ana.send(msg({ type: "start" }));
    expect((await beto.next("game", before)).reason).toBe("start");
  }, 180_000);

  it("reconexão com o cookie: cai no meio da partida e volta para o mesmo lugar, com a mesma tela", async () => {
    const { code, clients } = await lobby(2);
    const hub = h!.hub!;
    clients[0].send(msg({ type: "options", clock: "off" }));
    clients[0].send(msg({ type: "start" }));
    await clients[1].next("game");
    const [, beto] = clients;
    const betoSeat = hub.peek(code)!.members[1].seat!;

    // Beto cai: Ana vê o selo "caiu" na próxima tela.
    const before = clients[0].inbox.length;
    beto.close();
    await beto.waitClose();
    const update = await clients[0].next("game", before, 5000, (message) => message.seats[betoSeat].connected === false);
    expect(update.seats[betoSeat].connected).toBe(false);
    expect(hub.peek(code)!.members[1].connected).toBe(false);

    // Volta com o mesmo cookie (como depois de recarregar a página): `welcome` com a tela atual dele.
    expect(await beto.connect(code)).toBe(101);
    const welcome = await beto.next("game");
    const room = hub.peek(code)!;
    expect(welcome.reason).toBe("welcome");
    expect(welcome.you).toBe(betoSeat);
    expect(welcome.seq).toBe(room.seq);
    expect(welcome.view).toEqual(viewFor(room.game!, betoSeat));
    expect(room.members[1].connected).toBe(true);
    // E o GET da sala reconhece o lugar pelo cookie.
    expect((await beto.http("GET", `/api/rooms/${code}`)).json.member).toBe(true);
  });

  it("outra aba do mesmo lugar: a conexão antiga recebe `replaced` e fecha; o lugar continua conectado", async () => {
    const { code, clients } = await lobby(2);
    const ana = clients[0];
    const otherTab = new LiveClient(h!, ana.ip);
    otherTab.cookies.set(code, ana.cookies.get(code)!);
    expect(await otherTab.connect(code)).toBe(101);
    await ana.next("replaced");
    expect((await ana.waitClose()).code).toBe(4001);
    await otherTab.next("lobby");
    expect(h!.hub!.peek(code)!.members[0].connected).toBe(true);
  });
});

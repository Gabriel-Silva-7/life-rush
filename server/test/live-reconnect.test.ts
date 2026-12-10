import { afterEach, describe, expect, it } from "vitest";
import { currentContentVersion } from "../../rules/index.js";
import type { PlayerState } from "../../rules/index.js";
import { onlineConfig, roomReduce } from "../../rules/online/index.js";
import type { ReduceResult, Room, RoomInput, ServerMessage } from "../../rules/online/index.js";
import { LiveClient, msg, startLive } from "./live-helpers.js";
import type { LiveHarness } from "./live-helpers.js";

// Queda e volta pela rede, com relógio falso no hub (o tempo só anda quando o teste manda): o automático assume depois
// de 90 s, quem volta recebe a tela atual, "Sair da partida", o anfitrião do saguão, a outra aba e a versão diferente.
// A varredura de segredos (sentinelas no dinheiro e no banco de cada humano) cobre a queda, o automático e a volta.

const SEED = 2_718_281_828;
const cashOf = (seat: number) => (30 + seat) * 1_000_000 + 11;
const bankOf = (seat: number) => (40 + seat) * 1_000_000 + 11;
const NEAR = 500_000;

function plant(room: Room | null): Room | null {
  if (!room?.game || !room.seats || room.phase !== "playing") return room;
  const players = room.game.players.map((player, index): PlayerState => (room.seats![index].kind === "human" ? { ...player, cash: cashOf(index), bank: bankOf(index) } : player));
  return { ...room, game: { ...room.game, players } };
}

/** O relógio do hub e os quadros que o núcleo endereçou a cada humano (com os sentinelas plantados antes de cada entrada). */
class Probe {
  now = 5_000_000;
  readonly frames = new Map<string, string[]>();
  readonly hooks = {
    now: () => this.now,
    reduce: (room: Room | null, input: RoomInput, now: number): ReduceResult => roomReduce(plant(room), input, now),
    observe: (_code: string, _input: RoomInput, result: ReduceResult) => {
      for (const { to, message } of result.outbox) this.frames.set(to, [...(this.frames.get(to) ?? []), JSON.stringify(message)]);
    },
  };
}

function numbersOf(node: unknown, out: { key: string; value: number }[] = [], key = "") {
  if (typeof node === "number") out.push({ key, value: node });
  else if (node && typeof node === "object") for (const [name, child] of Object.entries(node)) numbersOf(child, out, name);
  return out;
}

/** Nenhum quadro para `seat` tem o dinheiro ou o banco de outro humano, nem a semente. Devolve quantos quadros viu. */
function sweep(frames: readonly string[], seat: number, humans: readonly number[]): number {
  for (const text of frames) {
    expect(text).not.toContain(String(SEED));
    expect(text).not.toContain("rngState");
    for (const { key, value } of numbersOf(JSON.parse(text))) {
      if (key === "money") continue;
      for (const other of humans) {
        if (other === seat) continue;
        if (Math.abs(value - cashOf(other)) < NEAR || Math.abs(value - bankOf(other)) < NEAR) {
          throw new Error(`Segredo do lugar ${other} (${value}) num quadro "${(JSON.parse(text) as ServerMessage).type}" para o lugar ${seat}`);
        }
      }
    }
  }
  return frames.length;
}

let h: LiveHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function lobby(humans: number, probe: Probe) {
  h = await startLive({ LIVE_TEST_SEED: String(SEED) }, probe.hooks);
  const names = ["Ana", "Beto", "Caio", "Duda"];
  const clients = Array.from({ length: humans }, (_, index) => new LiveClient(h!, `198.51.100.${10 + index}`));
  const code = await clients[0].create(names[0]);
  for (let index = 1; index < humans; index++) expect((await clients[index].join(code, names[index])).status).toBe(200);
  for (const client of clients) {
    expect(await client.connect(code)).toBe(101);
    client.send(msg({ type: "hello", contentVersion: currentContentVersion() }));
  }
  await clients.at(-1)!.next("lobby");
  return { code, clients };
}

async function start(code: string, clients: LiveClient[]) {
  clients[0].send(msg({ type: "options", clock: "off" }));
  clients[0].send(msg({ type: "start" }));
  for (const client of clients) await client.next("game");
  const room = h!.hub!.peek(code)!;
  const activeIndex = room.members.findIndex((member) => member.seat === room.game!.turn);
  return { room, activeIndex };
}

describe("queda e volta pela rede", () => {
  it("cai na vez: “caiu” para todos; 90 s depois o automático assume; a volta traz a tela atual e a vez marcada; nada secreto vaza", async () => {
    const probe = new Probe();
    const { code, clients } = await lobby(3, probe);
    const hub = h!.hub!;
    const { room, activeIndex } = await start(code, clients);
    const active = clients[activeIndex];
    const seat = room.members[activeIndex].seat!;
    const watcher = clients[(activeIndex + 1) % clients.length];
    const watcherSeat = room.members[(activeIndex + 1) % clients.length].seat!;

    // A conexão cai (fechada pela rede): todos veem o selo.
    let from = watcher.inbox.length;
    active.socket!.terminate();
    await watcher.next("game", from, 5000, (message) => message.seats[seat].connected === false);
    expect(hub.peek(code)!.members[activeIndex].connected).toBe(false);

    // 89 s depois, nada; aos 90 s, o automático joga a vez inteira.
    probe.now += onlineConfig.autoAfterMs - 1;
    hub.tick(code);
    expect(hub.peek(code)!.game!.turn).toBe(seat);
    probe.now += 1;
    from = watcher.inbox.length;
    hub.tick(code);
    const steps = await watcher.next("steps", from, 5000, (message) => message.player === seat && message.done);
    expect(steps.auto).toBe(true);
    const screen = await watcher.next("game", from, 5000, (message) => message.seats[seat].auto);
    expect(screen.seats[seat]).toMatchObject({ connected: false, auto: true, left: false });
    expect(screen.autoTurns).toContainEqual({ player: seat, week: 1 });
    expect(hub.peek(code)!.game!.turn).not.toBe(seat);

    // Volta com o mesmo cookie (recarregou a página e abriu o link de novo): o mesmo lugar e a tela atual.
    expect((await active.http("GET", `/api/rooms/${code}`)).json.member).toBe(true);
    expect(await active.connect(code)).toBe(101);
    const welcome = await active.next("game");
    expect(welcome).toMatchObject({ reason: "welcome", you: seat, seq: hub.peek(code)!.seq });
    expect(welcome.autoTurns).toContainEqual({ player: seat, week: 1 });
    expect(welcome.seats[seat]).toMatchObject({ connected: true, auto: false });
    await watcher.next("game", from, 5000, (message) => message.seats[seat].connected === true);

    // Varredura: tudo o que o núcleo mandou a cada humano, inclusive a queda, o automático e o `welcome`.
    const humans = hub.peek(code)!.members.map((member) => member.seat!);
    let frames = 0;
    for (const member of hub.peek(code)!.members) frames += sweep(probe.frames.get(member.id) ?? [], member.seat!, humans);
    expect(frames).toBeGreaterThan(10);
    // E o que chegou de fato pelo socket de quem assistiu.
    sweep(watcher.raw, watcherSeat, humans);
    expect(welcome.view.player.cash).toBe(cashOf(seat));
  });

  it("“Sair da partida”: o automático assume de vez e o lugar continua com o nome; os outros veem quem saiu", async () => {
    const probe = new Probe();
    const { code, clients } = await lobby(2, probe);
    const { room, activeIndex } = await start(code, clients);
    const leaver = clients[activeIndex];
    const seat = room.members[activeIndex].seat!;
    const watcher = clients[1 - activeIndex];
    const from = watcher.inbox.length;
    leaver.send(msg({ type: "leave" }));
    const screen = await watcher.next("game", from, 5000, (message) => message.seats[seat].left);
    expect(screen.seats[seat]).toMatchObject({ name: room.seats![seat].name, auto: true, left: true });
    const after = h!.hub!.peek(code)!;
    expect(after.game!.turn).not.toBe(seat);
    expect(after.game!.players[seat].name).toBe(room.seats![seat].name);
  });

  it("anfitrião fora do saguão por 60 s: o papel passa ao próximo por ordem de entrada", async () => {
    const probe = new Probe();
    const { code, clients } = await lobby(3, probe);
    const [ana, beto] = clients;
    ana.socket!.terminate();
    await beto.next("lobby", 0, 5000, (message) => !message.lobby.members[0].connected);
    probe.now += onlineConfig.hostHandoffMs;
    const from = beto.inbox.length;
    h!.hub!.tick(code);
    const moved = await beto.next("lobby", from);
    expect(moved.lobby).toMatchObject({ host: 1, you: 1 });
    // Ana volta como jogadora comum.
    expect(await ana.connect(code)).toBe(101);
    expect((await ana.next("lobby")).lobby).toMatchObject({ host: 1, you: 0 });
  });

  it("versão diferente: `outdated` e a conexão fecha (4002); o lugar fica guardado para depois de atualizar", async () => {
    const probe = new Probe();
    const { code, clients } = await lobby(2, probe);
    const beto = clients[1];
    beto.send(msg({ type: "hello", contentVersion: { ...currentContentVersion(), jobs: currentContentVersion().jobs + 1 } }));
    await beto.next("outdated");
    expect((await beto.waitClose()).code).toBe(4002);
    await beto.until(() => !h!.hub!.peek(code)!.members[1].connected, 5000, "a sala ver a queda");
    // Depois de atualizar a página: o mesmo cookie, a versão certa, o mesmo lugar.
    expect(await beto.connect(code)).toBe(101);
    beto.send(msg({ type: "hello", contentVersion: currentContentVersion() }));
    expect((await beto.next("lobby")).lobby.you).toBe(1);
    expect(beto.inbox.some((message) => message.type === "outdated")).toBe(false);
  });

  it("protocolo antigo: `outdated` também (o front e a API sobem em horas diferentes)", async () => {
    const probe = new Probe();
    const { clients } = await lobby(2, probe);
    const beto = clients[1];
    beto.send({ v: onlineConfig.protocolVersion - 1, type: "hello", contentVersion: currentContentVersion() });
    await beto.next("outdated");
    expect((await beto.waitClose()).code).toBe(4002);
  });
});

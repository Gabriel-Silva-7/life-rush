// Migrações do formato do salvamento (TS puro, sem DOM e sem armazenamento). Cada migração leva o payload de uma versão
// à seguinte e é uma função pura: não lê o conteúdo do jogo, só reorganiza campos e dá padrão aos novos. O que mudou
// no CONTEÚDO (ids que saíram, números novos) é outro assunto: ver `saveContent.ts`.

import { drawPortraits, isPortraitId } from "./portraits";

/** O payload ainda sem tipo: o que `JSON.parse` devolveu. */
export type RawSave = Record<string, unknown>;

/** Leva um payload da versão `n` à `n + 1`. `null` = o payload não tem o formato mínimo que a migração precisa. */
export type Migration = (raw: RawSave) => RawSave | null;

/** Migrações indexadas pela versão de ORIGEM: `1` leva a v1 à v2, e assim por diante, sem buracos. */
export type MigrationMap = Readonly<Record<number, Migration>>;

export const isRecord = (value: unknown): value is RawSave => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * v1 → v2. A v1 chamava a versão de `schemaVersion` e não repetia a versão do conteúdo fora da sessão. A v2 usa
 * `saveVersion`, traz `contentVersion` na raiz (a do conteúdo com que o jogo foi gravado) e ganha o campo `name`
 * (nome do jogo salvo à mão), que nos saves antigos nasce vazio.
 */
export const v1ToV2: Migration = (raw) => {
  const game = isRecord(raw.session) ? raw.session.game : undefined;
  if (!isRecord(game) || !isRecord(game.contentVersion)) return null;
  const next: RawSave = { ...raw, saveVersion: 2, contentVersion: game.contentVersion, name: null };
  delete next.schemaVersion;
  return next;
};

/**
 * v2 → v3. O dinheiro deixa de ser um número só e vira três: mão (`cash`), banco (`bank`) e dívida (`debt`). Cada jogador
 * da partida passa a ter: o dinheiro antigo em `cash` e `bank` = 0; se o dinheiro antigo era negativo, `cash` = 0 e
 * `debt` = o valor negativo, em positivo. A marca booleana `debt` da v2 (dinheiro negativo) sai. O resumo da semana
 * ganha `interest` = 0 (a v2 não cobrava juros). Os números de placar e resumo (`money`, nos `Stats`) seguem como eram:
 * é o dinheiro total (mão + banco − dívida), que na v2 era o próprio dinheiro.
 */
export const v2ToV3: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  const players: RawSave[] = [];
  for (const player of game.players) {
    if (!isRecord(player) || typeof player.money !== "number" || !Number.isFinite(player.money)) return null;
    const { money, debt: flag, ...rest } = player;
    void flag;
    players.push({ ...rest, cash: Math.max(0, money), bank: 0, debt: Math.max(0, -money) });
  }
  const summary = game.lastSummary;
  const lastSummary =
    isRecord(summary) && Array.isArray(summary.players)
      ? {
          ...summary,
          players: summary.players.map((row: unknown) =>
            isRecord(row) && isRecord(row.maintenance) && row.maintenance.interest === undefined ? { ...row, maintenance: { ...row.maintenance, interest: 0 } } : row,
          ),
        }
      : summary;
  return { ...raw, saveVersion: 3, session: { ...session, game: { ...game, players, lastSummary } } };
};

/**
 * v3 → v4. O banco passa a cobrar as horas por visita: cada jogador ganha `bankVisitPaid` = `false` (a próxima operação
 * no banco paga a visita, como acontecia com toda operação na v3).
 */
export const v3ToV4: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  if (!game.players.every(isRecord)) return null;
  const players = (game.players as RawSave[]).map((player) => ({ ...player, bankVisitPaid: false }));
  return { ...raw, saveVersion: 4, session: { ...session, game: { ...game, players } } };
};

/**
 * v4 → v5. O aluguel ganha vencimento com pagamento em casa, multa por atraso e carta de aviso. A moradia de cada jogador
 * ganha `rentPaid` = `false` (nada pago em casa ainda), `rentLast` = `null` (sem vencimento registrado) e `rentNotice`
 * aberta só se a semana salva for a do vencimento (`rentDueIn` 1). O resumo da semana ganha `rentLate` = `false`,
 * `rentFine` = 0 e `rentToDebt` = 0 (a v4 cobrava o aluguel sem multa).
 */
export const v4ToV5: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  const players: RawSave[] = [];
  for (const player of game.players) {
    if (!isRecord(player) || !isRecord(player.housing)) return null;
    const housing = player.housing;
    players.push({ ...player, housing: { ...housing, rentPaid: false, rentLast: null, rentNotice: housing.rentDueIn === 1 } });
  }
  const summary = game.lastSummary;
  const lastSummary =
    isRecord(summary) && Array.isArray(summary.players)
      ? {
          ...summary,
          players: summary.players.map((row: unknown) =>
            isRecord(row) && isRecord(row.maintenance) ? { ...row, maintenance: { rentLate: false, rentFine: 0, rentToDebt: 0, ...row.maintenance } } : row,
          ),
        }
      : summary;
  return { ...raw, saveVersion: 5, session: { ...session, game: { ...game, players, lastSummary } } };
};

/**
 * v5 → v6. Despejo e rede de segurança. A moradia ganha `rentArrears` (aluguel em aberto), `evictionNotice` (aviso),
 * `evicted`, `homeless` e `evictionCard`, todos zerados: a v5 não tinha despejo, então um atraso antigo fica só como
 * dívida comum e ninguém recebe aviso por ele. Cada jogador ganha `renegotiations` = 0, `interestFreeWeeks` = 0 e
 * `gigsThisWeek` = 0. O resumo da semana ganha os campos do despejo zerados.
 */
export const v5ToV6: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  const players: RawSave[] = [];
  for (const player of game.players) {
    if (!isRecord(player) || !isRecord(player.housing)) return null;
    const housing = player.housing;
    players.push({
      ...player,
      renegotiations: 0,
      interestFreeWeeks: 0,
      gigsThisWeek: 0,
      housing: { ...housing, rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false },
    });
  }
  const summary = game.lastSummary;
  const fresh = { evictionNotice: false, evicted: false, homelessNow: false, homelessHealth: 0, interestFrozen: false };
  const lastSummary =
    isRecord(summary) && Array.isArray(summary.players)
      ? { ...summary, players: summary.players.map((row: unknown) => (isRecord(row) && isRecord(row.maintenance) ? { ...row, maintenance: { ...fresh, ...row.maintenance } } : row)) }
      : summary;
  return { ...raw, saveVersion: 6, session: { ...session, game: { ...game, players, lastSummary } } };
};

/**
 * v6 → v7. Cada jogador ganha o papel (`role`). A partida gravada começou sem papéis, então ninguém recebe oferta nem
 * papel (`id: null`, `offer: []`) e o progresso começa zerado: a categoria Papel vale 0 para todos nessa partida. Cada
 * jogador ganha também `rentOnTime` (aluguéis pagos em dia): a v6 só guarda o último vencimento, então conta 1 se ele
 * foi pago (`rentLast` "paid") e 0 nos outros casos.
 */
export const v6ToV7: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  if (!game.players.every(isRecord)) return null;
  const players = (game.players as RawSave[]).map((player) => ({
    ...player,
    role: { id: null, offer: [], progress: { studies: 0, calmWeeks: 0, shifts: {}, social: 0 } },
    rentOnTime: isRecord(player.housing) && player.housing.rentLast === "paid" ? 1 : 0,
  }));
  return { ...raw, saveVersion: 7, session: { ...session, game: { ...game, players } } };
};

/**
 * v7 → v8. Cada jogador ganha o pet (`pet`). A partida gravada começou sem pets, então todos ficam sem pet, sem pontos
 * de Pet e sem histórico (a categoria Pet começa em 0; dá para comprar um pet a partir daí, se ainda estiver aberto).
 */
export const v7ToV8: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  if (!game.players.every(isRecord)) return null;
  const players = (game.players as RawSave[]).map((player) => ({
    ...player,
    pet: { id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [] },
  }));
  return { ...raw, saveVersion: 8, session: { ...session, game: { ...game, players } } };
};

/**
 * v8 → v9. Cada jogador ganha as pegadinhas (`prank`). A partida gravada começou sem a Banca do Zoeiro, então todos
 * ficam sem pegadinhas mandadas nem recebidas, sem efeito ativo, sem seguro e sem cartas.
 */
export const v8ToV9: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  if (!game.players.every(isRecord)) return null;
  const players = (game.players as RawSave[]).map((player) => ({
    ...player,
    prank: {
      sent: [],
      received: [],
      active: null,
      fineDue: false,
      insured: false,
      notices: [],
      lost: { money: 0, hours: 0, stress: 0 },
      spent: 0,
      visits: { now: {}, prev: {} },
    },
  }));
  return { ...raw, saveVersion: 9, session: { ...session, game: { ...game, players } } };
};

/**
 * v9 → v10. O jornal da cidade: o jogo ganha `news` (a manchete da semana) e o resumo da semana ganha `news` (a manchete
 * que valeu na semana resumida). Os saves antigos foram gravados sem jornal: as duas nascem `null` (sem manchete), e a
 * próxima semana sorteia a sua como sempre.
 */
export const v9ToV10: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game)) return null;
  const summary = game.lastSummary;
  const lastSummary = isRecord(summary) ? { ...summary, news: null } : summary;
  return { ...raw, saveVersion: 10, session: { ...session, game: { ...game, news: null, lastSummary } } };
};

/**
 * v10 → v11. A ordem do turno passa a girar a cada semana e fica guardada no jogo (`order`). Os saves antigos foram
 * gravados com a ordem fixa dos lugares: a semana em andamento segue com ela (`order` = 0, 1, 2…), e a próxima semana
 * já abre com a ordem nova.
 */
export const v10ToV11: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session) || !isRecord(game) || !Array.isArray(game.players)) return null;
  const order = game.players.map((_: unknown, index: number) => index);
  return { ...raw, saveVersion: 11, session: { ...session, game: { ...game, order } } };
};

/**
 * v11 → v12. Cada jogador ganha um retrato (`portraitId`). Os saves antigos não têm: o retrato é sorteado pela semente
 * da sessão, o mesmo sorteio de uma partida nova com essa semente (única migração que lê a lista de retratos do
 * conteúdo; um retrato já gravado fica). Nada de regra muda.
 */
export const v11ToV12: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session)) return null;
  if (!isRecord(game)) return { ...raw, saveVersion: 12 };
  if (!Array.isArray(game.players) || typeof session.seed !== "number") return null;
  const drawn = drawPortraits(session.seed, game.players.length);
  const players = game.players.map((player: unknown, index: number) => (isRecord(player) && isPortraitId(player.portraitId) ? player : isRecord(player) ? { ...player, portraitId: drawn[index] } : player));
  return { ...raw, saveVersion: 12, session: { ...session, game: { ...game, players } } };
};

/**
 * v12 → v13. Lazer decrescente: cada jogador ganha `leisureUses` (vezes de cada ação de lazer na semana). Os saves antigos
 * não contavam: a semana em andamento recomeça a contagem do zero (`{}`), e a próxima semana zera como sempre.
 */
export const v12ToV13: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session)) return null;
  if (!isRecord(game)) return { ...raw, saveVersion: 13 };
  if (!Array.isArray(game.players) || !game.players.every(isRecord)) return null;
  const players = (game.players as RawSave[]).map((player) => (isRecord(player.leisureUses) ? player : { ...player, leisureUses: {} }));
  return { ...raw, saveVersion: 13, session: { ...session, game: { ...game, players } } };
};

/**
 * v13 → v14. Hora que sobra vira descanso: o resumo da semana ganha `restStress` (Estresse aliviado pelas horas que
 * sobraram). O resumo gravado veio de uma virada sem essa regra: nasce 0.
 */
export const v13ToV14: Migration = (raw) => {
  const session = raw.session;
  const game = isRecord(session) ? session.game : undefined;
  if (!isRecord(session)) return null;
  if (!isRecord(game)) return { ...raw, saveVersion: 14 };
  const summary = game.lastSummary;
  const lastSummary =
    isRecord(summary) && Array.isArray(summary.players)
      ? { ...summary, players: summary.players.map((row: unknown) => (isRecord(row) && isRecord(row.maintenance) ? { ...row, maintenance: { restStress: 0, ...row.maintenance } } : row)) }
      : summary;
  return { ...raw, saveVersion: 14, session: { ...session, game: { ...game, lastSummary } } };
};

/** A duração ausente identifica uma partida de 12 semanas. */
export const v14ToV15: Migration = (raw) => ({ ...raw, saveVersion: 15 });

/** As migrações desta build. Cada formato novo acrescenta uma entrada aqui (e um teste). */
export const saveMigrations: MigrationMap = {
  1: v1ToV2, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6, 6: v6ToV7, 7: v7ToV8, 8: v8ToV9, 9: v9ToV10, 10: v10ToV11, 11: v11ToV12, 12: v12ToV13, 13: v13ToV14, 14: v14ToV15,
};

/** A versão que esta build grava: uma depois da última migração. */
export const versionAfter = (migrations: MigrationMap): number => Math.max(0, ...Object.keys(migrations).map(Number)) + 1;
export const SAVE_VERSION = versionAfter(saveMigrations);

/** A versão que o payload declara: `saveVersion` (v2 em diante) ou `schemaVersion` (a v1). `null` se não declara nenhuma. */
export function versionOf(raw: RawSave): number | null {
  const declared = raw.saveVersion ?? raw.schemaVersion;
  return typeof declared === "number" && Number.isInteger(declared) ? declared : null;
}

export type MigrationResult =
  | { readonly ok: true; readonly raw: RawSave; readonly from: number }
  | { readonly ok: false; readonly refusal: "corrupt" | "unknown_version" | "newer_version" };

/**
 * Leva o payload até a versão atual, uma migração por vez. Versão que não é inteira ou não declarada: `corrupt`.
 * Versão mais nova que a desta build: `newer_version`. Versão sem caminho de migração (zero, negativa ou com buraco no
 * mapa): `unknown_version`. Nunca lança e não altera o objeto recebido.
 */
export function migrateSave(raw: RawSave, migrations: MigrationMap = saveMigrations, target: number = versionAfter(migrations)): MigrationResult {
  const from = versionOf(raw);
  if (from === null) return { ok: false, refusal: "corrupt" };
  if (from > target) return { ok: false, refusal: "newer_version" };
  let current = raw;
  for (let version = from; version < target; version++) {
    const migrate = migrations[version];
    if (!migrate) return { ok: false, refusal: "unknown_version" };
    const next = migrate(current);
    if (next === null) return { ok: false, refusal: "corrupt" };
    current = next;
  }
  return { ok: true, raw: current, from };
}

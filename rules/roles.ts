import rolesData from "../content/roles.json";
import { drawBelow, nextRandom } from "./rng";
import type { PlayerState, RoleId, RoleProgress, RoleState } from "./types";

// Papéis: puro e portável. Só lê o jogador e content/roles.json. O papel não muda nenhuma regra do jogo: só conta o
// progresso e dá pontos (inteiros, arredondados para baixo, até o teto). O progresso de todos os papéis é contado para
// todo jogador, para o cartão mostrar e para a conta não depender de quando o papel foi escolhido.

export type RoleKind = "study" | "calmWeek" | "jobs" | "bank" | "social";

export interface RoleDef {
  readonly id: RoleId;
  readonly label: string;
  /** Complexidade (1 a 3). */
  readonly stars: number;
  readonly kind: RoleKind;
  /** Pontos por unidade. */
  readonly points: number;
  readonly max: number;
  readonly unit: string;
  readonly units: string;
  /** O que dá ponto (texto do cartão). */
  readonly how: string;
  readonly tip: string;
  /** Regra própria do papel (só o de 3 estrelas tem). */
  readonly rule?: string;
  readonly actionId?: string;
  readonly maxStress?: number;
  readonly minHappiness?: number;
  readonly minShifts?: number;
  readonly per?: number;
  readonly prankCost?: number;
  /**
   * Comportamento do bot com o papel: `boost` (peso extra), `weights` (atributos que levam o boost) e `minPerWeek` (só no
   * papel de estudos: estudos mínimos por semana jogada, contando desde a semana 1, até `forceUpTo` ou o teto do papel).
   */
  readonly bot: { readonly boost: number; readonly weights?: readonly ("money" | "health" | "education" | "happiness" | "stress")[]; readonly minPerWeek?: number; readonly forceUpTo?: number };
}

export const roleDefs: readonly RoleDef[] = rolesData.roles as readonly RoleDef[];
export const roleIds: readonly RoleId[] = roleDefs.map((role) => role.id);
export const rolesVersion = rolesData.version;
/** Quantos papéis cada jogador recebe para escolher. */
export const roleOfferSize = rolesData.offer;
const preferences = rolesData.bots.preference as Readonly<Record<string, readonly RoleId[]>>;

export function roleById(id: string | null | undefined): RoleDef | undefined {
  return roleDefs.find((role) => role.id === id);
}

export const emptyProgress = (): RoleProgress => ({ studies: 0, calmWeeks: 0, shifts: {}, social: 0 });

/**
 * Sal do sorteio dos papéis: um fluxo próprio, derivado só da semente da partida, para o sorteio não mexer na sequência
 * principal do RNG (clima, eventos e objetivos ficam iguais para a mesma semente). Constante de implementação.
 */
const ROLE_SALT = 0x3c6ef372;

/** Começo do fluxo de sorteio dos papéis de uma partida. */
export function roleStream(seed: number): number {
  return nextRandom(nextRandom((seed ^ ROLE_SALT) >>> 0));
}

/** Os papéis oferecidos a um jogador: `roleOfferSize` papéis diferentes, na ordem do sorteio. */
export function drawOffer(rngState: number): { readonly offer: readonly RoleId[]; readonly rngState: number } {
  const pool = [...roleIds];
  const offer: RoleId[] = [];
  let state = rngState;
  for (let k = 0; k < Math.min(roleOfferSize, pool.length); k++) {
    const draw = drawBelow(state, pool.length);
    state = draw.rngState;
    offer.push(pool.splice(draw.value, 1)[0]);
  }
  return { offer, rngState: state };
}

/** Preferência de um perfil de bot (vazia para perfis fora da tabela). */
export function rolePreference(profile: string | null): readonly RoleId[] {
  return (profile && preferences[profile]) || [];
}

/**
 * Escolha do bot entre os papéis oferecidos: o primeiro na ordem de preferência do perfil. Sem nenhum dos dois na
 * preferência (ou perfil fora da tabela), sorteia entre os oferecidos com uma amostra de `rngState`.
 */
export function botRoleChoice(profile: string | null, offer: readonly RoleId[], rngState: number): { readonly role: RoleId; readonly rngState: number } {
  const order = rolePreference(profile);
  for (const id of order) if (offer.includes(id)) return { role: id, rngState };
  const draw = drawBelow(rngState, offer.length);
  return { role: offer[draw.value], rngState: draw.rngState };
}

/** O papel é o preferido do perfil (o 1º da lista). Perfis fora da tabela não têm preferido. */
export function isPreferredRole(profile: string | null, role: RoleId | null): boolean {
  return role !== null && rolePreference(profile)[0] === role;
}

/**
 * Papéis da abertura da partida: a oferta de cada jogador e, para os bots, a escolha feita na hora. Humanos começam
 * sem papel (`id: null`) e escolhem na tela de escolha.
 */
export function assignRoles(seed: number, seats: readonly Pick<PlayerState, "kind" | "profile">[]): readonly RoleState[] {
  let state = roleStream(seed >>> 0);
  return seats.map((seat): RoleState => {
    const drawn = drawOffer(state);
    state = drawn.rngState;
    if (seat.kind !== "bot") return { id: null, offer: drawn.offer, progress: emptyProgress() };
    const choice = botRoleChoice(seat.profile, drawn.offer, state);
    state = choice.rngState;
    return { id: choice.role, offer: drawn.offer, progress: emptyProgress() };
  });
}

/** Por que o papel não pode ser escolhido agora (ou `null`). */
export function roleBlocker(role: RoleState, id: string): "already_chosen" | "unknown_role" | null {
  if (role.id !== null) return "already_chosen";
  if (!role.offer.includes(id as RoleId) || !roleById(id)) return "unknown_role";
  return null;
}

// ---------- progresso ----------

/** Depois de uma ação do catálogo: conta o estudo e o turno de trabalho. */
export function trackAction(role: RoleState, actionId: string, workedJob: string | null): RoleState {
  const study = roleDefs.some((def) => def.kind === "study" && def.actionId === actionId);
  if (!study && workedJob === null) return role;
  const progress = role.progress;
  return {
    ...role,
    progress: {
      ...progress,
      studies: progress.studies + (study ? 1 : 0),
      shifts: workedJob === null ? progress.shifts : { ...progress.shifts, [workedJob]: (progress.shifts[workedJob] ?? 0) + 1 },
    },
  };
}

/** Depois de resolver a carta de evento: conta a opção social. */
export function trackEvent(role: RoleState, social: boolean): RoleState {
  return social ? { ...role, progress: { ...role.progress, social: role.progress.social + 1 } } : role;
}

const calm = roleDefs.find((def) => def.kind === "calmWeek");

/** A semana terminou tranquila: Estresse até o limite e Felicidade a partir do mínimo (valores depois da virada). */
export function isCalmWeek(player: Pick<PlayerState, "stress" | "happiness">): boolean {
  return calm !== undefined && player.stress <= (calm.maxStress ?? 0) && player.happiness >= (calm.minHappiness ?? 0);
}

/** Depois da virada da semana: conta a semana tranquila. */
export function trackWeek(role: RoleState, player: Pick<PlayerState, "stress" | "happiness">): RoleState {
  return isCalmWeek(player) ? { ...role, progress: { ...role.progress, calmWeeks: role.progress.calmWeeks + 1 } } : role;
}

// ---------- pontos ----------

/** Empregos diferentes com pelo menos `minShifts` turnos. */
export function jobsDone(progress: RoleProgress, minShifts: number): number {
  return Object.values(progress.shifts).filter((count) => count >= minShifts).length;
}

/** Unidades do papel que o jogador tem agora (estudos, semanas, empregos, $ no banco ou eventos sociais). */
export function roleUnits(def: RoleDef, player: Pick<PlayerState, "role" | "bank">): number {
  const progress = player.role.progress;
  switch (def.kind) {
    case "study":
      return progress.studies;
    case "calmWeek":
      return progress.calmWeeks;
    case "jobs":
      return jobsDone(progress, def.minShifts ?? 1);
    case "bank":
      return Math.floor(Math.max(0, player.bank) / (def.per ?? 1));
    case "social":
      return progress.social;
  }
}

/** Pontos que um papel daria ao jogador agora: unidades × pontos, até o teto. */
export function pointsFor(def: RoleDef, player: Pick<PlayerState, "role" | "bank">): number {
  return Math.min(def.max, Math.max(0, roleUnits(def, player) * def.points));
}

/** Pontos do papel escolhido (0 sem papel). */
export function rolePoints(player: Pick<PlayerState, "role" | "bank">): number {
  const def = roleById(player.role.id);
  return def ? pointsFor(def, player) : 0;
}

/** Unidades que faltam para o teto. */
export function unitsToMax(def: RoleDef): number {
  return Math.ceil(def.max / def.points);
}

/**
 * Variação no custo das pegadinhas da Banca para este jogador (negativo = desconto). É o único ponto em que um papel
 * mexe numa regra; quem cobrar as pegadinhas soma este valor ao custo.
 */
export function pranksCostModifier(player: Pick<PlayerState, "role">): number {
  return roleById(player.role.id)?.prankCost ?? 0;
}

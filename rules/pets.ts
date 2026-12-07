import petsData from "../content/pets.json";
import scoring from "../content/scoring.json";
import { clampAttribute, gainInRange } from "./core";
import { livesAt } from "./living";
import { petFootPerk } from "./travel";
import type { Attribute, PetId, PetState, PetWeekReport, PlayerState } from "./types";

// Pets: puro e portável. Só lê o jogador e content/pets.json (e o teto da categoria Pet em content/scoring.json).
// Compra no balcão do Shopping, cuidado semanal em casa, humor de 0 ao máximo, pontos por semana e um perk por pet.

export type PetPerk =
  | { readonly kind: "endWeek"; readonly attribute: Attribute; readonly amount: number }
  | { readonly kind: "firstFootTrip"; readonly hours: number };

export interface PetDef {
  readonly id: PetId;
  readonly label: string;
  readonly emoji: string;
  readonly price: number;
  /** Ração por semana: o custo do cuidado. */
  readonly food: number;
  readonly perk: PetPerk;
  readonly perkText: string;
  readonly blurb: string;
}

export const petDefs: readonly PetDef[] = petsData.pets as readonly PetDef[];
export const petIds: readonly PetId[] = petDefs.map((def) => def.id);
export const petsVersion = petsData.version;
export const petBuy = petsData.buy;
export const petCare = petsData.care;
/** Humor máximo (o de um pet bem cuidado). */
export const petMoodMax = petsData.mood.max;
/** Humor mínimo para o perk valer. */
export const petPerkMinMood = petsData.perk.minMood;
/** Teto dos pontos de Pet na partida (o da categoria). */
export const petPointsMax = scoring.categories.pet.max;
/** Teto da Felicidade passiva somada na virada (todas as fontes passivas juntas). */
export const passiveHappinessCap = petsData.passiveHappinessCap;
export const petText = petsData.text;
const botRules = petsData.bots;
/** Regras de compra e cuidado dos bots (content/pets.json › bots). */
export const petBots = botRules;

export function petById(id: string | null | undefined): PetDef | undefined {
  return petDefs.find((def) => def.id === id);
}

export const emptyPet = (): PetState => ({ id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [] });

/** Pontos que uma semana rende com o humor dado (o do fim da semana). */
export function weeklyPetPoints(mood: number): number {
  const table = petsData.points.byMood;
  return table[Math.max(0, Math.min(table.length - 1, mood))] ?? 0;
}

/** Pontos de Pet do jogador agora (já com o teto). */
export function petPoints(player: Pick<PlayerState, "pet">): number {
  return Math.min(petPointsMax, Math.max(0, player.pet.points));
}

/** Aviso da compra: quanto um pet bem cuidado rende por semana e o teto, com os números que valem. */
export function petBuyNotice(): string {
  return petText.buyNotice.replace("{weekly}", String(weeklyPetPoints(petMoodMax))).replace("{max}", String(petPointsMax));
}

/**
 * Lugares em que o jogador pode cuidar do pet: a casa em que ele mora (apartamento ou cobertura) ou, sem-teto, a praça
 * (`care.homelessPlaces`).
 */
export function petCarePlaces(player: Pick<PlayerState, "housing">): readonly string[] {
  if (player.housing.homeless) return petCare.homelessPlaces;
  return petCare.places.filter((placeId) => livesAt(placeId, player.housing));
}

/** Custo do cuidado desta semana: a ração do pet (0 sem pet). */
export function petFood(player: Pick<PlayerState, "pet">): number {
  return petById(player.pet.id)?.food ?? 0;
}

/** A compra de pets ainda está aberta nesta semana. */
export const petShopOpen = (week: number): boolean => week <= petBuy.lastWeek;

/** O perk do pet vale agora (humor no mínimo ou acima). */
export function perkActive(pet: Pick<PetState, "id" | "mood">): boolean {
  return pet.id !== null && pet.mood >= petPerkMinMood;
}

/**
 * Compra: o pet chega com o humor máximo e a semana da compra já conta como cuidada (período de graça). Os pontos já
 * ganhos e a lista dos que foram embora ficam.
 */
export function adoptPet(pet: PetState, id: PetId, week: number): PetState {
  return { ...pet, id, mood: petMoodMax, boughtWeek: week, cared: true };
}

/** Cuidado da semana. */
export function careForPet(pet: PetState): PetState {
  return { ...pet, cared: true };
}

/** Começo de semana: o cuidado e a 1ª viagem a pé voltam a valer. */
export function petNewWeek(pet: PetState): PetState {
  return pet.cared || pet.footWalked ? { ...pet, cared: false, footWalked: false } : pet;
}

/** Depois de uma viagem a pé entre prédios diferentes: o perk de viagem fica gasto até a próxima semana. */
export function petAfterFootTrip(pet: PetState): PetState {
  return pet.footWalked ? pet : { ...pet, footWalked: true };
}

/** Horas que o perk de viagem tira da 1ª viagem a pé da semana (ver `petFootPerk`). */
export { petFootPerk };

/** Uma fonte de Felicidade passiva da virada (hoje, só o perk do pet). */
export interface PassiveSource {
  readonly source: string;
  readonly amount: number;
}

/** Fontes de Felicidade passiva do jogador nesta virada, com o humor já atualizado. */
export function passiveHappinessSources(pet: Pick<PetState, "id" | "mood">): readonly PassiveSource[] {
  const def = petById(pet.id);
  if (!def || !perkActive(pet) || def.perk.kind !== "endWeek" || def.perk.attribute !== "happiness") return [];
  return [{ source: `pet:${def.id}`, amount: def.perk.amount }];
}

/** Soma das fontes de Felicidade passiva, até o teto da semana. */
export function cappedPassiveHappiness(sources: readonly PassiveSource[], cap: number = passiveHappinessCap): number {
  const total = sources.reduce((sum, item) => sum + Math.max(0, item.amount), 0);
  return Math.min(cap, total);
}

/** Aplica uma variação de atributo com a faixa alta (só nos ganhos de Saúde, Educação e Felicidade) e o clamp. */
function applyAttribute(player: PlayerState, attribute: Attribute, amount: number): PlayerState {
  if (amount === 0) return player;
  const before = player[attribute];
  const delta = attribute === "stress" ? amount : gainInRange(before, amount);
  return { ...player, [attribute]: clampAttribute(before + delta) };
}

/**
 * Virada da semana do pet de um jogador (depois da manutenção): humor, pontos, perk ou ida para a vizinha. Sem pet,
 * nada muda e o relatório é `null`.
 * - Com cuidado (ou na semana da compra), o humor volta ao máximo; sem cuidado, cai.
 * - Humor 0: o pet vai morar com a vizinha (Estresse +5, sem pontos e sem perk nesta virada).
 * - Senão, ganha os pontos da semana pelo humor, até o teto, e o perk vale com o humor no mínimo ou acima.
 */
export function petWeekEnd(input: PlayerState): { readonly player: PlayerState; readonly report: PetWeekReport | null } {
  const pet = input.pet;
  const def = petById(pet.id);
  if (!def) return { player: input, report: null };
  const cared = pet.cared;
  const mood = cared ? petMoodMax : Math.max(0, pet.mood - petsData.mood.dropPerWeek);

  if (mood <= 0) {
    const stress = clampAttribute(input.stress + petsData.leave.stress);
    const player: PlayerState = {
      ...input,
      stress,
      pet: { ...pet, id: null, mood: 0, boughtWeek: 0, cared: false, gone: [...pet.gone, def.id] },
    };
    return {
      player,
      report: { id: def.id, moodBefore: pet.mood, mood: 0, cared, points: 0, left: true, leaveStress: stress - input.stress, perk: {} },
    };
  }

  const points = Math.max(0, Math.min(petPointsMax - pet.points, weeklyPetPoints(mood)));
  let player: PlayerState = { ...input, pet: { ...pet, mood, points: pet.points + points } };
  const perk: Partial<Record<Attribute, number>> = {};
  if (perkActive({ id: def.id, mood }) && def.perk.kind === "endWeek") {
    const attribute = def.perk.attribute;
    const amount = attribute === "happiness" ? cappedPassiveHappiness(passiveHappinessSources({ id: def.id, mood })) : def.perk.amount;
    const before = player[attribute];
    player = applyAttribute(player, attribute, amount);
    if (player[attribute] !== before) perk[attribute] = player[attribute] - before;
  }
  return { player, report: { id: def.id, moodBefore: pet.mood, mood, cared, points, left: false, leaveStress: 0, perk } };
}

// ---------- bots ----------

/** O pet que o perfil (ou estratégia) de bot compra; `null` fora da tabela. */
export function botPetChoice(profile: string | null): PetId | null {
  const id = profile ? (botRules.preference as Readonly<Record<string, string>>)[profile] : undefined;
  return petById(id)?.id ?? null;
}

/**
 * O bot quer comprar o pet agora: na janela de semanas, sem pet, sem dívida e com o mínimo de dinheiro (em mão, ou mão
 * mais banco quando `minCashCountsBank`).
 */
export function botWantsPet(player: Pick<PlayerState, "pet" | "cash" | "bank" | "debt">, week: number): boolean {
  const money = player.cash + (botRules.minCashCountsBank ? player.bank : 0);
  return player.pet.id === null && week >= botRules.buyFromWeek && week <= botRules.buyToWeek && money >= botRules.minCash && player.debt === 0;
}

/** O bot quer cuidar do pet nesta semana: tem pet, ainda não cuidou e tem o mínimo em mão. */
export function botWantsCare(player: Pick<PlayerState, "pet" | "cash">): boolean {
  return player.pet.id !== null && !player.pet.cared && player.cash >= botRules.careMinCash;
}

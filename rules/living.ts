// Moradia e sono de UM jogador (TS puro). Antes viviam num motor monolítico; aqui servem ao motor, aos bots e à
// interface com a mesma conta.
import balance from "../content/balance.json";
import { sleepLevels } from "./catalog";
import type { Offer } from "./catalog";
import { attributes } from "./core";
import { newsGains } from "./news";
import type { NewsId } from "./news";
import { sleepSavingFor } from "./travel";
import type { Attribute, Equipment, Housing, PlayerState, RestBonus, SleepLevel } from "./types";

/** O que a moradia e o sono precisam saber de quem age (vale também para a projeção da interface). */
export type Sleeper = Pick<PlayerState, "housing" | "equipment" | "restBonus"> & Partial<Pick<PlayerState, "leisureUses">>;

const leisureRepeat = balance.leisureRepeat;

/** A ação entra no lazer decrescente (`balance.leisureRepeat.actions`)? */
export function isRepeatLeisure(offer: Pick<Offer, "actionId">): boolean {
  return leisureRepeat.actions.includes(offer.actionId);
}

/** Vezes que o jogador já fez esta ação de lazer decrescente na semana (0 fora da lista). */
export function leisureUsesOf(player: Partial<Pick<PlayerState, "leisureUses">>, offer: Pick<Offer, "actionId">): number {
  return isRepeatLeisure(offer) ? player.leisureUses?.[offer.actionId] ?? 0 : 0;
}

/**
 * Fração do efeito (em bps) que esta vez da ação dá: a 1ª vez na semana, `bps[0]`; a 2ª, `bps[1]`; dali em diante a
 * última. Fora da lista, 10000 (efeito cheio).
 */
export function leisureRepeatBps(player: Partial<Pick<PlayerState, "leisureUses">>, offer: Pick<Offer, "actionId">): number {
  if (!isRepeatLeisure(offer)) return 10_000;
  const table = leisureRepeat.bps;
  return table[Math.min(leisureUsesOf(player, offer), table.length - 1)];
}

/** Contagem do lazer decrescente depois de fazer a ação (a mesma contagem se a ação não é da lista). */
export function nextLeisureUses(player: Pick<PlayerState, "leisureUses">, offer: Pick<Offer, "actionId">): PlayerState["leisureUses"] {
  if (!isRepeatLeisure(offer)) return player.leisureUses;
  return { ...player.leisureUses, [offer.actionId]: leisureUsesOf(player, offer) + 1 };
}

/** O jogador mora neste lugar? O apartamento é de quem não se mudou; a cobertura, de quem se mudou. Sem-teto não mora. */
export function livesAt(placeId: string, housing: Housing): boolean {
  if (housing.homeless) return false;
  if (placeId === "cobertura") return housing.tier === "nice";
  if (placeId === "home") return housing.tier !== "nice";
  return false;
}

const noEquipment: Equipment = { fridge: false, bed: false, luxuryBed: false };

/** Bens que valem agora: despejado com aluguel em aberto, os itens de casa ficam bloqueados (continuam seus). */
export function usableEquipment(player: { readonly housing: Housing; readonly equipment: Equipment }): Equipment {
  return player.housing.evicted ? noEquipment : player.equipment;
}

/** Nível do sono hoje: a cama luxuosa só vale morando na cobertura; sem cama, colchão no chão. */
export function sleepLevel(player: { readonly housing: Housing; readonly equipment: Equipment }): SleepLevel {
  const equipment = usableEquipment(player);
  if (player.housing.tier === "nice" && equipment.luxuryBed) return "luxury";
  return equipment.bed ? "simple" : "mattress";
}

/** Horas que o bônus do sono poupa numa coisa de custo `hours` (0 se não aplica). Nunca baixa de 1 h. */
export function sleepSaving(player: { readonly restBonus: RestBonus | null }, hours: number): number {
  return sleepSavingFor(player.restBonus, hours);
}

/** Custo em horas da oferta para este jogador (o que é exibido e o que é cobrado). Descansar nunca usa o bônus. */
export function offerHours(player: { readonly restBonus: RestBonus | null }, offer: Offer): number {
  return offer.sleeps ? offer.hours : offer.hours - sleepSaving(player, offer.hours);
}

/**
 * Efeitos da oferta para este jogador: o descanso vem do nível do sono; as outras ações, do catálogo. A manchete da
 * semana (`news`) pode somar a um atributo. No lazer decrescente, a fração desta vez na semana (`leisureRepeatBps`) vale
 * sobre o total, arredondada em direção a zero.
 */
export function effectsFor(player: Sleeper, offer: Offer, news: NewsId | null = null): Readonly<Record<Attribute, number>> {
  const source = offer.sleeps ? sleepLevels[sleepLevel(player)].effects : offer.effects;
  const extra = newsGains(news, offer);
  const bps = leisureRepeatBps(player, offer);
  const total: Record<Attribute, number> = { health: 0, education: 0, happiness: 0, stress: 0 };
  for (const attribute of attributes) total[attribute] = Math.trunc((((source[attribute] ?? 0) + (extra[attribute] ?? 0)) * bps) / 10_000) || 0;
  return total;
}

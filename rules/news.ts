// Jornal da cidade: uma manchete por semana (ou nenhuma) que muda uma regra para todos os jogadores só durante aquela
// semana. TS puro e determinístico: o sorteio usa o PRNG do jogo e o efeito é lido pelas mesmas funções que cobram
// preço, horas e efeitos de ações e viagens (então humano, bots e interface veem os mesmos números).
import newspaper from "../content/newspaper.json";
import { drawBelow } from "./rng";
import type { Attribute } from "./types";

/** Id de uma manchete de `content/newspaper.json`. */
export type NewsId = string;

/** Quais ações uma manchete atinge: a ação precisa atender a TODOS os campos dados. */
export interface NewsTarget {
  readonly actionId?: string;
  /** Marca `tags` da ação no catálogo (`outdoor`, `culture`, `shop`). */
  readonly tag?: string;
  /** Só ações de lazer (`leisure` > 0). */
  readonly leisure?: boolean;
}

export type NewsEffect =
  /** As ações do lugar ficam indisponíveis na semana (caminhar até lá continua valendo). */
  | { readonly kind: "closed"; readonly placeId: string }
  /** Horas a mais em cada caminhada a pé. */
  | { readonly kind: "walkHours"; readonly hours: number }
  /** Variação do preço das ações do alvo (o preço nunca fica abaixo de $0). */
  | { readonly kind: "price"; readonly target: NewsTarget; readonly money: number }
  /** Variação de um atributo nas ações do alvo. */
  | { readonly kind: "gain"; readonly target: NewsTarget; readonly attribute: Attribute; readonly amount: number };

export interface Headline {
  readonly id: NewsId;
  /** Tipo do efeito: duas semanas seguidas nunca trazem o mesmo tipo. */
  readonly type: string;
  readonly weight: number;
  /** Duração do efeito em semanas: sempre 1 (vale da abertura ao fim da semana em que a manchete saiu). */
  readonly weeks: 1;
  readonly headline: string;
  readonly text: string;
  /** Texto do efeito; `{valor}` vira o número do efeito, sem sinal. */
  readonly effectText: string;
  readonly effect: NewsEffect;
  /** Dica opcional de missão secreta. */
  readonly hint?: string;
}

/** O que a manchete precisa saber de uma ação (um recorte da oferta do catálogo). */
export interface NewsOffer {
  readonly actionId: string;
  readonly leisure: number;
  readonly tags?: readonly string[];
}

export const headlines: readonly Headline[] = newspaper.headlines as readonly Headline[];
export const newsVersion = newspaper.version;
/** Peso de uma semana sem manchete, no mesmo sorteio das manchetes. */
export const noNewsWeight = newspaper.noNewsWeight;
/** Maior variação de preço que uma manchete pode dar, em $. */
export const newsMoneyCap = newspaper.moneyCap;
/** Teto das horas a mais por caminhada quando a chuva e a manchete valem juntas. */
export const walkExtraCap = newspaper.walkExtraCap;

export function headlineById(id: NewsId | null | undefined): Headline | undefined {
  return id ? headlines.find((headline) => headline.id === id) : undefined;
}

/** O número do efeito, sem sinal (o que entra no lugar de `{valor}`). */
export function effectValue(effect: NewsEffect): number {
  switch (effect.kind) {
    case "closed":
      return 0;
    case "walkHours":
      return Math.abs(effect.hours);
    case "price":
      return Math.min(newsMoneyCap, Math.abs(effect.money));
    case "gain":
      return Math.abs(effect.amount);
  }
}

/** Texto do efeito com o número já preenchido (“Caminhadas custam +1 horas nesta semana.”). */
export function effectTextOf(headline: Headline): string {
  return headline.effectText.replace("{valor}", String(effectValue(headline.effect)));
}

/**
 * Manchete da semana: uma amostra do PRNG entre as manchetes cujo `type` difere do da semana anterior, mais o peso de
 * “sem notícia”. `id: null` = semana sem manchete. Gasta sempre exatamente uma amostra.
 */
export function drawNews(rngState: number, previous: NewsId | null): { readonly id: NewsId | null; readonly rngState: number } {
  const blocked = headlineById(previous)?.type;
  const eligible = headlines.filter((headline) => headline.type !== blocked && headline.weight > 0);
  const total = noNewsWeight + eligible.reduce((sum, headline) => sum + headline.weight, 0);
  if (total <= 0) return { id: null, rngState };
  const draw = drawBelow(rngState, total);
  let end = noNewsWeight;
  if (draw.value < end) return { id: null, rngState: draw.rngState };
  for (const headline of eligible) {
    end += headline.weight;
    if (draw.value < end) return { id: headline.id, rngState: draw.rngState };
  }
  return { id: null, rngState: draw.rngState };
}

/** A ação está no alvo? */
export function hitsTarget(target: NewsTarget, offer: NewsOffer): boolean {
  if (target.actionId !== undefined && target.actionId !== offer.actionId) return false;
  if (target.tag !== undefined && !(offer.tags ?? []).includes(target.tag)) return false;
  if (target.leisure && !(offer.leisure > 0)) return false;
  return true;
}

/** O lugar está fechado pela manchete desta semana. */
export function newsClosed(news: NewsId | null, placeId: string): boolean {
  const effect = headlineById(news)?.effect;
  return effect?.kind === "closed" && effect.placeId === placeId;
}

/** Variação de preço que a manchete dá à ação (limitada a `newsMoneyCap`). Quem cobra garante o piso de $0. */
export function newsPriceDelta(news: NewsId | null, offer: NewsOffer): number {
  const effect = headlineById(news)?.effect;
  if (effect?.kind !== "price" || !hitsTarget(effect.target, offer)) return 0;
  return Math.max(-newsMoneyCap, Math.min(newsMoneyCap, effect.money));
}

/** Variações de atributo que a manchete soma à ação. */
export function newsGains(news: NewsId | null, offer: NewsOffer): Readonly<Partial<Record<Attribute, number>>> {
  const effect = headlineById(news)?.effect;
  if (effect?.kind !== "gain" || !hitsTarget(effect.target, offer)) return {};
  return { [effect.attribute]: effect.amount };
}

/** Horas a mais por caminhada a pé que a manchete pede (antes de somar com a chuva). */
export function newsWalkHours(news: NewsId | null): number {
  const effect = headlineById(news)?.effect;
  return effect?.kind === "walkHours" ? Math.max(0, effect.hours) : 0;
}

/**
 * Horas a mais numa caminhada a pé com a chuva (`weather`) e a manchete (`news`). Cada uma sozinha vale inteira; juntas,
 * o extra não passa de `walkExtraCap` (nem fica abaixo da maior das duas).
 */
export function walkExtraWith(weather: number, news: number): number {
  if (weather <= 0 || news <= 0) return weather + news;
  return Math.min(weather + news, Math.max(weather, news, walkExtraCap));
}

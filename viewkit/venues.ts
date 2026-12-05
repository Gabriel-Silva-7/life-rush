// Conteúdo de apresentação dos 20 destinos (content/venues.json) e a regra de “o que mostrar no menu”.
// TS puro, testado. As ações reais vêm do catálogo das regras (offersAt); aqui só o texto e a arte.
import venues from "../content/venues.json";
import { livesAt, offersAt } from "../rules";
import type { GameView, Offer, PlayerView } from "../rules";
import { fridgeHowTo } from "./describe";

export interface Venue {
  readonly tagline: string;
  readonly about: string;
  /** O que depende de um sistema futuro (nunca vira botão). */
  readonly future?: string;
  readonly artAlt?: string;
  /** Texto e alt por estágio de bens/moradia (apartamento e cobertura). */
  readonly variants?: Readonly<Record<string, { readonly about: string; readonly artAlt: string }>>;
  /** Apartamento depois de se mudar para a cobertura. */
  readonly leftAbout?: string;
  /** Cobertura habitada, sem a cama luxuosa. */
  readonly residentAbout?: string;
  /** Posição (% da arte) do selo do estoque da geladeira. */
  readonly fridgeAt?: readonly [number, number];
}

/** Estágio de arte: `geladeira`, `cama`, `geladeira-cama` (apartamento) e `cama-luxuosa` (cobertura); `null` = base. */
export type InteriorStage = string;

export const venueById = venues.places as unknown as Readonly<Record<string, Venue>>;

/** Lugares em que o estoque da geladeira importa (cozinhar ou comprar). */
export const FRIDGE_PLACES: ReadonlySet<string> = new Set(["home", "cobertura", "mercado"]);

export type VenueKind = "shop" | "store" | "transport" | "actions" | "visit";

/**
 * `shop` = vitrine de comida que enche a geladeira; `store` = loja de bens da moradia (só compras únicas);
 * `transport` = Terminal (bilhete) e Revenda (carro): compras de transporte com quadro de viagens;
 * `actions` = serviços; `visit` = sem ação no MVP.
 */
export function venueKind(placeId: string): VenueKind {
  const list = offersAt(placeId);
  if (list.length === 0) return "visit";
  if (list.some((offer) => offer.fridge > 0)) return "shop";
  if (list.every((offer) => offer.ticket || offer.vehicle || offer.pass)) return "transport";
  return list.every((offer) => offer.unlock) ? "store" : "actions";
}

export function hasProvisional(list: readonly Offer[]): boolean {
  return list.some((offer) => offer.source === "provisional");
}

/**
 * Estágio do interior para os bens e a moradia do jogador. Apartamento: combinação independente de geladeira e
 * cama (some depois de se mudar). Cobertura: a cama luxuosa só aparece morando lá.
 */
export function interiorStage(placeId: string, player: PlayerView): InteriorStage | null {
  if (placeId === "home") {
    if (!livesAt("home", player.housing)) return null;
    const parts = [player.equipment.fridge && "geladeira", player.equipment.bed && "cama"].filter(Boolean);
    return parts.length > 0 ? parts.join("-") : null;
  }
  if (placeId === "cobertura") return livesAt("cobertura", player.housing) && player.equipment.luxuryBed ? "cama-luxuosa" : null;
  return null;
}

/** Texto e alt do lugar já resolvidos para o estado atual (cai no texto base se não houver variante). */
export function venueText(placeId: string, player: PlayerView): { about?: string; artAlt?: string; stage: InteriorStage | null } {
  const venue = venueById[placeId];
  const stage = interiorStage(placeId, player);
  const variant = stage ? venue?.variants?.[stage] : undefined;
  let about = variant?.about ?? venue?.about;
  if (placeId === "home" && !livesAt("home", player.housing)) about = venue?.leftAbout ?? about;
  if (placeId === "cobertura" && livesAt("cobertura", player.housing) && !variant) about = venue?.residentAbout ?? about;
  return { about, artAlt: variant?.artAlt ?? venue?.artAlt, stage };
}

/** Ofertas que o menu lista: sem ação de quem não mora ali e sem “cozinhar” antes de ter a geladeira. */
export function visibleOffers(state: GameView, placeId: string): readonly Offer[] {
  const { equipment, housing } = state.player;
  return offersAt(placeId).filter((offer) => {
    if (offer.resident && !livesAt(offer.placeId, housing)) return false;
    if (offer.shownWith && !equipment[offer.shownWith]) return false;
    return true;
  });
}

/** Aviso do lugar conforme a moradia e os bens (indica onde conseguir o que falta), ou `null`. */
export function placeNotice(state: GameView, placeId: string): string | null {
  const { equipment, housing } = state.player;
  const lives = livesAt(placeId, housing);
  if ((placeId === "home" || placeId === "cobertura") && lives && !equipment.fridge) {
    return `Você ainda não tem geladeira. ${fridgeHowTo()} Até lá, o descanso e as refeições fora (Restaurante) seguem valendo.`;
  }
  if (placeId === "cobertura" && !lives) {
    const bed = equipment.luxuryBed
      ? "Você já tem a cama luxuosa: ela passa a valer quando você morar aqui."
      : "Compre a cama luxuosa na Loja de móveis para o sono perfeito.";
    return `Hoje você só visita: sem bônus de luxo e sem móveis de graça. Para morar aqui, mude-se (taxa única provisória, sem aluguel por enquanto). ${bed}`;
  }
  if (placeId === "home" && !lives) return null;
  return null;
}

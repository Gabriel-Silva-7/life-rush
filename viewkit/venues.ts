// Conteúdo de apresentação dos 21 destinos (content/venues.json) e a regra de “o que mostrar no menu”.
// TS puro, testado. As ações reais vêm do catálogo das regras (offersAt); aqui só o texto e a arte.
import balance from "../content/balance.json";
import venues from "../content/venues.json";
import { bankPlaceId, homelessHealthLoss, livesAt, offersAt, petBuy, petCarePlaces, rentDueThisWeek, rentOf, usableEquipment } from "../rules";
import type { BankOp, GameView, Offer, PlayerView } from "../rules";
import { fridgeHowTo } from "./describe";

export interface Venue {
  readonly tagline: string;
  readonly about: string;
  /** Artigo do nome do lugar (“a” Lanchonete, “o” Mercado), para frases como “Trabalhe na Lanchonete”. */
  readonly article?: "a" | "o";
  /** Título da seção das ações que não são trabalho, quando o lugar também tem emprego (“Comer”). */
  readonly actionsTitle?: string;
  readonly artAlt?: string;
  /** Texto e alt por estágio de bens/moradia (apartamento e cobertura). */
  readonly variants?: Readonly<Record<string, { readonly about: string; readonly artAlt: string }>>;
  /** Apartamento depois de se mudar para a cobertura. */
  readonly leftAbout?: string;
  /** Cobertura habitada, sem a cama luxuosa. */
  readonly residentAbout?: string;
  /** Posição (% da arte) do selo do estoque da geladeira. */
  readonly fridgeAt?: readonly [number, number];
  /** Texto de cada operação do banco (só o banco). */
  readonly ops?: Readonly<Record<BankOp, BankOpText>>;
}

export interface BankOpText {
  readonly label: string;
  readonly button: string;
  readonly blurb: string;
  readonly chips: readonly string[];
}

/** Estágio de arte: `geladeira`, `cama`, `geladeira-cama` (apartamento) e `cama-luxuosa` (cobertura); `null` = base. */
export type InteriorStage = string;

export const venueById = venues.places as unknown as Readonly<Record<string, Venue>>;

/** Lugares em que o estoque da geladeira importa (cozinhar ou comprar). */
export const FRIDGE_PLACES: ReadonlySet<string> = new Set(["home", "cobertura", "mercado"]);

/** Texto da operação do banco (de content/venues.json). */
export function bankOpText(op: BankOp): BankOpText {
  const text = venueById[bankPlaceId]?.ops?.[op];
  if (!text) throw new Error(`Falta o texto da operação do banco: ${op}`);
  return text;
}

export type VenueKind = "shop" | "store" | "transport" | "bank" | "actions" | "visit";

/**
 * `shop` = vitrine de comida que enche a geladeira; `store` = loja de bens da moradia (só compras únicas);
 * `transport` = Terminal (bilhete) e Revenda (carro): compras de transporte com quadro de viagens;
 * `bank` = o banco (operações com valor livre, fora do catálogo de ações);
 * `actions` = serviços; `visit` = lugar sem ação, só para passar.
 */
export function venueKind(placeId: string): VenueKind {
  if (placeId === bankPlaceId) return "bank";
  const list = offersAt(placeId);
  if (list.length === 0) return "visit";
  if (list.some((offer) => offer.fridge > 0)) return "shop";
  if (list.every((offer) => offer.ticket || offer.vehicle || offer.pass)) return "transport";
  return list.every((offer) => offer.unlock || offer.pet) ? "store" : "actions";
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

/**
 * Ofertas que o menu lista: sem ação de quem não mora ali, sem “cozinhar” antes de ter a geladeira e sem “cuidar do
 * pet” sem pet ou fora da casa em que ele vive.
 */
export function visibleOffers(state: GameView, placeId: string): readonly Offer[] {
  const { housing } = state.player;
  const equipment = usableEquipment(state.player);
  return offersAt(placeId).filter((offer) => {
    if (offer.resident && !livesAt(offer.placeId, housing)) return false;
    if (offer.shownWith && !equipment[offer.shownWith]) return false;
    if (offer.petCare && (state.player.pet.id === null || !petCarePlaces(state.player).includes(offer.placeId))) return false;
    // Pagar o aluguel só aparece na semana do vencimento (depois de pago, fica marcado como pago).
    if (offer.rent && !rentDueThisWeek(housing)) return false;
    return true;
  });
}

export interface MenuSection {
  readonly id: "all" | "work" | "actions" | "pets";
  /** Título visível da seção; `null` quando o lugar tem uma lista só. */
  readonly title: string | null;
  readonly offers: readonly Offer[];
}

/**
 * Divide as ofertas de um lugar em “Trabalho” e as demais ações (“Comer”, “Treinar”…) quando ele tem as duas coisas, para o
 * emprego nunca se misturar com o serviço. Quem tem o emprego deste lugar vê o trabalho primeiro; os outros, as ações.
 */
export function menuSections(placeId: string, list: readonly Offer[], job: string | null): readonly MenuSection[] {
  // O balcão de pets é uma seção própria dentro do lugar (hoje, o Shopping), depois das outras ações.
  const pets = list.filter((offer) => offer.pet);
  if (pets.length > 0) {
    const others = menuSections(placeId, list.filter((offer) => !offer.pet), job).filter((section) => section.offers.length > 0);
    const titled = others.length === 1 && others[0].title === null ? [{ ...others[0], id: "actions" as const, title: venueById[placeId]?.actionsTitle ?? "Móveis" }] : others;
    return [...titled, { id: "pets", title: `Balcão ${petBuy.counter}`, offers: pets }];
  }
  const work = list.filter((offer) => offer.kind === "work");
  const rest = list.filter((offer) => offer.kind !== "work");
  if (work.length === 0 || rest.length === 0) return [{ id: "all", title: null, offers: list }];
  const workFirst = work.some((offer) => offer.job === job);
  const sections: MenuSection[] = [
    { id: "work", title: "Trabalho", offers: work },
    { id: "actions", title: venueById[placeId]?.actionsTitle ?? "Outras ações", offers: rest },
  ];
  return workFirst ? sections : sections.reverse();
}

/** Tipo de oferta que aparece no subtítulo da lista de Destinos (a ordem aqui é a ordem em que aparecem). */
export type OfferTag = "trabalho" | "comida" | "estudo" | "lazer" | "saude" | "compras" | "transporte" | "moradia" | "banco";

const tagOrder: readonly OfferTag[] = ["trabalho", "comida", "estudo", "lazer", "saude", "compras", "transporte", "moradia", "banco"];
const tagLabels = venues.summary.tags as Readonly<Record<OfferTag, string>>;

/** Tipo de uma ação, lido dos próprios dados dela (efeitos, estoque, compra, emprego), nunca do nome do lugar. */
export function offerTag(offer: Offer): OfferTag | null {
  if (offer.kind === "work" || offer.kind === "apply") return "trabalho";
  if (offer.moves || offer.sleeps) return "moradia";
  if (offer.fridge !== 0 || offer.meals > 0) return "comida";
  if (offer.ticket || offer.pass || offer.vehicle) return "transporte";
  if (offer.unlock || offer.pet) return "compras";
  if (offer.leisure > 0) return "lazer";
  if ((offer.effects.education ?? 0) > 0) return "estudo";
  if ((offer.effects.health ?? 0) > 0 || (offer.effects.stress ?? 0) < 0) return "saude";
  return null;
}

export interface DestinationSummary {
  /** Subtítulo curto (“Trabalho · comida”) ou o texto neutro dos lugares sem ação. */
  readonly text: string;
  /** Sem nenhuma ação para o jogador agora: a lista mostra o lugar esmaecido. */
  readonly empty: boolean;
}

/**
 * Subtítulo do lugar na lista de Destinos, derivado das ações que o jogador de fato vê ali (`visibleOffers`). Lugar sem
 * nenhuma ação (ou com ações que não são para ele, como o apartamento deixado para trás) fica `empty`. O banco conta as
 * operações de dinheiro, que ficam fora do catálogo de ações.
 */
export function destinationSummary(state: GameView, placeId: string): DestinationSummary {
  const found = new Set<OfferTag | null>(visibleOffers(state, placeId).map(offerTag));
  if (placeId === bankPlaceId) found.add("banco");
  const tags = tagOrder.filter((tag) => found.has(tag));
  if (tags.length === 0) return { text: venues.summary.empty, empty: true };
  const text = tags.map((tag) => tagLabels[tag]).join(" · ");
  return { text: text.charAt(0).toUpperCase() + text.slice(1), empty: false };
}

/** Aviso do lugar conforme a moradia e os bens (indica onde conseguir o que falta), ou `null`. */
export function placeNotice(state: GameView, placeId: string): string | null {
  const { equipment, housing } = state.player;
  const lives = livesAt(placeId, housing);
  if (placeId === "home" && housing.homeless) {
    return `Você foi despejado e está sem-teto: sem descanso em casa e Saúde −${homelessHealthLoss} por semana. Quite o aluguel atrasado ($${housing.rentArrears}) pagando dívida no Banco para voltar ao Quarto. Enquanto isso, dá para descansar na Praça.`;
  }
  if ((placeId === "home" || placeId === "cobertura") && lives && housing.evicted) {
    return `Despejo: os itens de casa (geladeira e camas) ficam bloqueados até quitar o aluguel atrasado ($${housing.rentArrears}) pagando dívida no Banco.`;
  }
  if ((placeId === "home" || placeId === "cobertura") && lives && !equipment.fridge) {
    return `Você ainda não tem geladeira. ${fridgeHowTo()} Até lá, o descanso e as refeições fora (Lanchonete) seguem valendo.`;
  }
  if (placeId === "cobertura" && !lives) {
    const bed = equipment.luxuryBed
      ? "Você já tem a cama luxuosa: ela passa a valer quando você morar aqui."
      : "Compre a cama luxuosa na Loja de móveis para o sono perfeito.";
    return `Hoje você só visita: sem bônus de luxo e sem móveis de graça. Para morar aqui, pague a taxa de mudança (única); depois o aluguel é de $${rentOf("nice", state.week)} a cada ${balance.rent.everyWeeks} semanas. ${bed}`;
  }
  if (placeId === "home" && !lives) return null;
  return null;
}

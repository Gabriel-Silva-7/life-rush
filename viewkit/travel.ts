// Viagem na interface: os três modos para um destino, o que cada um custa e por que algum não cabe. TS puro,
// testado. Nenhuma conta própria: todo número vem de `travelQuote` (rules/travel.ts), então o custo exibido é o cobrado.
import { busFare, busMinBase, sleepLevels, travelModes, travelQuote } from "../rules";
import type { Action, GameView, Place, TravelMode, TravelQuote } from "../rules";

export const modeNames: Readonly<Record<TravelMode, string>> = { foot: "A pé", bus: "Ônibus", car: "Carro" };

/** Uma forma de ir a um destino, já cotada pelas regras. */
export interface TripOption {
  readonly mode: TravelMode;
  readonly quote: TravelQuote;
  /** O que despachar ao confirmar (a pé = `Walk{to}` puro, como sempre foi). */
  readonly action: Action;
  /** Pode ser confirmada agora: as regras aceitam e traz vantagem sobre ir a pé (a pé sempre que as horas dão). */
  readonly actionable: boolean;
  /** Custa dinheiro ou consome o bilhete: só vale depois de uma confirmação explícita. */
  readonly paid: boolean;
  /** Motivo curto, em texto, quando não cabe (ou quando não traz vantagem). */
  readonly reason: string | null;
  /** Vantagem em texto, quando traz (“−2 h pelo carro”, “mesmo tempo, mas poupa a carga do sono”). */
  readonly perk: string | null;
}

export interface TripOptions {
  /** Sempre a pé, ônibus e carro, nessa ordem (a pé é o padrão e vence empates). */
  readonly options: readonly TripOption[];
  /** Há pelo menos um modo além de a pé que cabe agora e ajuda: só então a escolha merece um passo extra. */
  readonly alternatives: boolean;
}

function reasonFor(quote: TravelQuote, foot: TravelQuote, state: GameView): string | null {
  switch (quote.blocker) {
    case "no_service":
      if (quote.sameBuilding) return "Mesmo prédio: não precisa de ônibus nem de carro.";
      return `Ônibus só serve trechos de ${busMinBase} h ou mais a pé.`;
    case "no_car":
      return "Você ainda não tem carro: compre na Revenda de carros.";
    case "insufficient_money":
      return `Falta dinheiro em mão: faltam $${Math.max(0, quote.fare - state.player.cash)} para a tarifa ($${quote.fare}).`;
    case "debt_limit":
      return "A dívida está no limite: só dá para comprar comida e pagar a dívida no banco.";
    case "insufficient_hours":
      return `Faltam ${quote.hours - state.hours} h: custa ${quote.hours} h e restam ${state.hours} h.`;
    case null:
      return quote.mode !== "foot" && !isBetter(quote, foot) ? `Sem vantagem: a pé também leva ${foot.hours} h.` : null;
    default:
      return "Indisponível agora.";
  }
}

/** Traz vantagem sobre ir a pé: menos horas, ou as mesmas horas gastando menos carga do bônus de sono. */
function isBetter(quote: TravelQuote, foot: TravelQuote): boolean {
  return quote.hours < foot.hours || (quote.hours === foot.hours && quote.sleepSaved < foot.sleepSaved);
}

function perkFor(quote: TravelQuote, foot: TravelQuote): string | null {
  if (quote.mode === "foot" || !isBetter(quote, foot)) return null;
  if (quote.hours < foot.hours) return quoteSavings(quote).join(" · ");
  return "mesmo tempo, mas poupa a carga do sono";
}

/** Todos os modos para ir de `from` a `to`, com cotação, motivo e vantagem. A pé é sempre o primeiro e o padrão. */
export function tripOptions(state: GameView, from: Place, to: Place): TripOptions {
  const foot = travelQuote(state.player, state.weather, from, to, "foot", undefined, state.news);
  const options = travelModes.map((mode): TripOption => {
    const quote = mode === "foot" ? foot : travelQuote(state.player, state.weather, from, to, mode, undefined, state.news);
    const reason = reasonFor(quote, foot, state);
    const actionable = quote.blocker === null && (mode === "foot" || isBetter(quote, foot));
    const action: Action =
      mode === "foot"
        ? { type: "Walk", to: to.id }
        : { type: "Walk", to: to.id, mode, ...(quote.payment ? { pay: quote.payment } : {}) };
    return { mode, quote, action, actionable, paid: quote.fare > 0 || quote.ticketUsed, reason, perk: perkFor(quote, foot) };
  });
  return { options, alternatives: options.some((option) => option.mode !== "foot" && option.actionable) };
}

/** A opção que vale para o modo marcado: ele próprio se pode ser confirmado; senão, a primeira que pode (a pé vence). */
export function chosenOption(trip: TripOptions, mode: TravelMode): TripOption | undefined {
  return trip.options.find((option) => option.mode === mode && option.actionable) ?? trip.options.find((option) => option.actionable);
}

/** Custo curto: “3 h”, “Ônibus · $8 · 2 h”, “Ônibus · bilhete · 2 h”, “Carro · 1 h”. */
export function quoteLabel(quote: TravelQuote): string {
  if (quote.mode === "foot") return `${quote.hours} h`;
  const pay = quote.passUsed ? "passe" : quote.ticketUsed ? "bilhete" : quote.fare > 0 ? `$${quote.fare}` : "";
  return [modeNames[quote.mode], pay, `${quote.hours} h`].filter(Boolean).join(" · ");
}

/** Texto falado do custo: modo, dinheiro e tempo (o mesmo valor que será cobrado). */
export function quoteSpoken(quote: TravelQuote): string {
  if (quote.sameBuilding) return `no mesmo prédio, sem custo de deslocamento, ${quote.hours} horas`;
  const how = quote.mode === "foot" ? "a pé" : quote.mode === "bus" ? "de ônibus" : "de carro";
  const pay = quote.passUsed ? ", com passe ativo, tarifa zero" : quote.ticketUsed ? ", com o bilhete pendente" : quote.fare > 0 ? `, ${quote.fare} moedas` : ", grátis";
  return `${how}${pay}, ${quote.hours} horas`;
}

/** Por que cada parte do tempo mudou: “−1 h pelo ônibus”, “−1 h pelo sono”. */
export function quoteSavings(quote: TravelQuote): string[] {
  const parts: string[] = [];
  if (quote.modeSaved > 0) parts.push(`−${quote.modeSaved} h ${quote.mode === "bus" ? "pelo ônibus" : "pelo carro"}`);
  if (quote.sleepSaved > 0) parts.push(`−${quote.sleepSaved} h pelo sono`);
  return parts;
}

/** Nome acessível do botão que confirma a ida: a pé segue o texto de sempre; o resto diz modo, preço e tempo. */
export function goLabel(placeName: string, option: TripOption): string {
  const { quote } = option;
  if (quote.sameBuilding) return `Ir para ${placeName}, pelo elevador, no mesmo prédio, ${quote.hours} h`;
  if (quote.mode === "foot") return `Ir para ${placeName}, ${quote.hours} h`;
  return `${option.paid ? "Confirmar e ir" : "Ir"} para ${placeName}, ${quoteSpoken(quote)}`;
}

/** Texto visível do botão de confirmação (modo, preço e tempo à vista antes de qualquer cobrança). */
export function goText(option: TripOption): string {
  const { quote } = option;
  if (quote.sameBuilding) return `Ir de elevador · ${quote.hours} h`;
  if (quote.mode === "foot") return `Ir a pé · ${quote.hours} h`;
  if (quote.passUsed) return `Ir de ônibus · passe ativo, $0 · ${quote.hours} h`;
  if (quote.ticketUsed) return `Ir de ônibus · bilhete · ${quote.hours} h`;
  if (quote.fare > 0) return `Pagar $${quote.fare} e ir de ônibus · ${quote.hours} h`;
  return `Ir de carro · ${quote.hours} h`;
}

/**
 * Dica curta para a faixa do destino (antes de escolher): as alternativas que cabem, ou o motivo de o ônibus não
 * caber quando o trecho é longo. `null` quando só a pé faz sentido.
 */
export function alternativesHint(trip: TripOptions): string | null {
  const useful = trip.options.filter((option) => option.mode !== "foot" && option.actionable);
  if (useful.length > 0) return `Também dá: ${useful.map((option) => quoteLabel(option.quote)).join(" · ")}`;
  const blocked = trip.options.find((option) => option.mode === "bus" && option.quote.blocker === "insufficient_money");
  return blocked?.reason ? `Ônibus: ${blocked.reason}` : null;
}

/** Botão “Ir pra lá” de um destino: usa as mesmas cotações da escolha de viagem, sem conta própria. */
export interface GoThere {
  /** Há outra forma de ir que cabe e ajuda: o botão abre a escolha de viagem (a pé, ônibus, carro) em vez de andar. */
  readonly chooses: boolean;
  /** Motivo de não poder ir a pé agora (e sem outra forma), ou `null`. */
  readonly blocked: string | null;
  readonly text: string;
  readonly label: string;
}

/** Texto e comportamento do “Ir pra lá” para `trip` (ausente quando já se está no destino: devolve `null`). */
export function goThere(trip: TripOptions | undefined, placeName: string): GoThere | null {
  if (!trip) return null;
  const foot = trip.options[0];
  if (trip.alternatives) {
    return { chooses: true, blocked: null, text: "Ir pra lá · escolher como ir", label: `Ir pra lá, ${placeName}, escolher como ir` };
  }
  if (foot.quote.sameBuilding) {
    return {
      chooses: false,
      blocked: foot.quote.blocker === null ? null : foot.reason,
      text: `Ir pra lá · elevador, ${foot.quote.hours} h`,
      label: `Ir pra lá, ${placeName}, pelo elevador, no mesmo prédio, ${foot.quote.hours} horas`,
    };
  }
  return {
    chooses: false,
    blocked: foot.quote.blocker === null ? null : foot.reason,
    text: `Ir pra lá · ${foot.quote.hours} h`,
    label: `Ir pra lá, ${placeName}, a pé, ${foot.quote.hours} horas`,
  };
}

/**
 * Horas que faltam para ir a um destino quando nem a pé dá e nenhuma outra forma serve (0 quando dá para ir, ou quando há
 * outra forma que cabe: a escolha de viagem abre e cada modo explica o seu motivo). Vem da cotação, sem conta própria.
 */
export function footShortfall(trip: TripOptions | undefined, hoursLeft: number): number {
  const foot = trip?.options[0];
  if (!trip || !foot || trip.alternatives || foot.quote.blocker !== "insufficient_hours") return 0;
  return Math.max(0, foot.quote.hours - hoursLeft);
}

/** A regra do bônus de sono nas viagens, em uma frase (escolha de viagem com bônus ativo). */
export function sleepTravelRule(): string {
  const hours = sleepLevels.simple.saving?.hours ?? 1;
  return `Regra do sono: −${hours} h depois do modo, só se ainda restar mais de 1 h; nunca abaixo de 1 h, e gasta 1 carga apenas quando realmente poupa tempo.`;
}

export { busFare };

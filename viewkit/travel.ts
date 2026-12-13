// Viagem na interface: os três modos para um destino, o que cada um custa e por que algum não serve. TS puro,
// testado. Nenhuma conta própria: tudo vem de `travelQuote` (rules/travel.ts). O tempo fica escondido do jogador: nada
// aqui escreve horas (ônibus e carro são "mais rápidos"), e faltar tempo nunca bloqueia antes do toque.
import { busFare, travelModes, travelQuote } from "../rules";
import type { Action, GameView, Place, TravelMode, TravelQuote } from "../rules";

export const modeNames: Readonly<Record<TravelMode, string>> = { foot: "A pé", bus: "Ônibus", car: "Carro" };
export const carTravelBenefit = "Encurta as viagens longas, de graça. Nas curtas, não poupa tempo.";

/** Uma forma de ir a um destino, já cotada pelas regras. */
export interface TripOption {
  readonly mode: TravelMode;
  readonly quote: TravelQuote;
  /** O que despachar ao confirmar (a pé = `Walk{to}` puro, como sempre foi). */
  readonly action: Action;
  /** Pode ser tocada: as regras aceitam (ou só falta tempo, que o jogador descobre tentando) e traz vantagem sobre ir a pé. */
  readonly actionable: boolean;
  /** Custa dinheiro ou consome o bilhete: só vale depois de uma confirmação explícita. */
  readonly paid: boolean;
  /** Motivo curto, em texto, quando não cabe (ou quando não traz vantagem). */
  readonly reason: string | null;
  /** Vantagem em texto, quando traz (“o carro encurta o caminho”, “poupa a carga do sono”). */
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
      return "O ônibus não serve este trecho.";
    case "no_car":
      return "Você ainda não tem carro: compre na Revenda de carros.";
    case "insufficient_money":
      return `Falta dinheiro em mão: faltam $${Math.max(0, quote.fare - state.player.cash)} para a tarifa ($${quote.fare}).`;
    case "debt_limit":
      return "A dívida está no limite: só dá para comprar comida e pagar a dívida no banco.";
    case "insufficient_hours":
    case null:
      if (quote.mode === "foot" || isBetter(quote, foot)) return null;
      return quote.mode === "car" && quote.modeSaved === 0
        ? "Trecho curto. O carro não poupa tempo aqui."
        : "Sem vantagem sobre ir a pé.";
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
  const savings = quote.hours < foot.hours ? quoteSavings(quote) : ["poupa a carga do sono"];
  if (quote.mode === "car" && quote.modeSaved === 0) {
    if (foot.weatherHours > 0) savings.push("evita a demora da chuva a pé");
    if (foot.newsHours > 0) savings.push("evita o atraso a pé anunciado na Gazeta");
    if (foot.prankHours > quote.prankHours) savings.push("evita o atraso da pegadinha a pé");
    return `Trecho curto. O carro não encurta o caminho, mas ${savings.join(" e ")}.`;
  }
  return savings.join(" · ");
}

/** Todos os modos para ir de `from` a `to`, com cotação, motivo e vantagem. A pé é sempre o primeiro e o padrão. */
export function tripOptions(state: GameView, from: Place, to: Place): TripOptions {
  const foot = travelQuote(state.player, state.weather, from, to, "foot", undefined, state.news);
  const options = travelModes.map((mode): TripOption => {
    const quote = mode === "foot" ? foot : travelQuote(state.player, state.weather, from, to, mode, undefined, state.news);
    const reason = reasonFor(quote, foot, state);
    // Faltar tempo não tira a opção: o jogador toca e as regras recusam sem gastar nada.
    const open = quote.blocker === null || quote.blocker === "insufficient_hours";
    const actionable = open && (mode === "foot" || isBetter(quote, foot));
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

/** Custo curto, sem horas: “a pé”, “Ônibus · $8 · encurta o caminho”, “Carro · encurta o caminho”. */
export function quoteLabel(quote: TravelQuote): string {
  if (quote.mode === "foot") return "a pé";
  const pay = quote.passUsed ? "passe" : quote.ticketUsed ? "bilhete" : quote.fare > 0 ? `$${quote.fare}` : "";
  return [modeNames[quote.mode], pay, quote.modeSaved > 0 ? "encurta o caminho" : ""].filter(Boolean).join(" · ");
}

/** Texto falado do custo: modo e dinheiro (o tempo não é dito). */
export function quoteSpoken(quote: TravelQuote): string {
  if (quote.sameBuilding) return "no mesmo prédio, sem deslocamento";
  const how = quote.mode === "foot" ? "a pé" : quote.mode === "bus" ? "de ônibus" : "de carro";
  const pay = quote.passUsed ? ", com passe ativo, tarifa zero" : quote.ticketUsed ? ", com o bilhete pendente" : quote.fare > 0 ? `, ${quote.fare} moedas` : ", grátis";
  return `${how}${pay}${quote.modeSaved > 0 ? ", encurta o caminho" : ""}`;
}

/** O que encurta a viagem, sem número nem duração: “o ônibus encurta o caminho”, “o sono encurta”. */
export function quoteSavings(quote: TravelQuote): string[] {
  const parts: string[] = [];
  if (quote.modeSaved > 0) parts.push(`${quote.mode === "bus" ? "o ônibus" : "o carro"} encurta o caminho`);
  if (quote.sleepSaved > 0) parts.push("o sono encurta");
  return parts;
}

/** Nome acessível do botão que confirma a ida: a pé só o destino; o resto diz modo e preço. */
export function goLabel(placeName: string, option: TripOption): string {
  const { quote } = option;
  if (quote.sameBuilding) return `Ir para ${placeName}, pelo elevador, no mesmo prédio`;
  if (quote.mode === "foot") return `Ir para ${placeName}`;
  return `${option.paid ? "Confirmar e ir" : "Ir"} para ${placeName}, ${quoteSpoken(quote)}`;
}

/** Texto visível do botão de confirmação (modo e preço à vista antes de qualquer cobrança). */
export function goText(option: TripOption): string {
  const { quote } = option;
  if (quote.sameBuilding) return "Ir de elevador";
  if (quote.mode === "foot") return "Ir a pé";
  if (quote.passUsed) return "Ir de ônibus · passe ativo, $0";
  if (quote.ticketUsed) return "Ir de ônibus · bilhete";
  if (quote.fare > 0) return `Pagar $${quote.fare} e ir de ônibus`;
  return "Ir de carro";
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
  /** Motivo de não poder ir a pé agora (e sem outra forma), ou `null`. Faltar tempo nunca é motivo: o jogador tenta. */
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
  const blocked = foot.quote.blocker === null || foot.quote.blocker === "insufficient_hours" ? null : foot.reason;
  if (foot.quote.sameBuilding) {
    return { chooses: false, blocked, text: "Ir pra lá · elevador", label: `Ir pra lá, ${placeName}, pelo elevador, no mesmo prédio` };
  }
  return { chooses: false, blocked, text: "Ir pra lá", label: `Ir pra lá, ${placeName}, a pé` };
}

/** A regra do bônus de sono nas viagens, em uma frase (escolha de viagem com bônus ativo). */
export function sleepTravelRule(): string {
  return "Regra do sono: depois de dormir numa cama, o sono encurta algumas viagens; cada vez que encurta, gasta uma carga.";
}

export { busFare };

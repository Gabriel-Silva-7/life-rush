// Texto de apresentação da Banca do Zoeiro (balcão, cartas de começo de turno, placar e avisos). TS puro, testado. As
// regras dão os números e os motivos; aqui viram frases.
import { closedPlace, lastSaleWeek, prankById, prankCounter, prankInsurance, prankLimits, prankText, protectedPlaces } from "../rules";
import type { GameView, PlayerView, PrankHit, PrankId, PrankNotice, PrankRejection, PrankShop, PrankShopEffect } from "../rules";

import { takesTime } from "./time";

type NameOf = (index: number) => string;
type PlaceName = (placeId: string) => string;

/** Nome do balcão. */
export const counterName = prankCounter.label;

/** Nome curto com o emoji (“📱 Trote no celular”). */
export function prankName(id: PrankId | string): string {
  const def = prankById(id);
  return def ? `${def.emoji} ${def.label}` : id;
}

const fill = (template: string, values: Readonly<Record<string, string | number>>) =>
  Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);

/** Por que a Banca recusa (frase curta, para a linha do item ou o aviso depois do clique). */
export function prankBlockerText(reason: PrankRejection, context: { readonly effect?: string; readonly target?: string; readonly week?: number; readonly weeks?: number; readonly cash?: number; readonly price?: number; readonly hours?: number }): string {
  const target = context.target ?? "o alvo";
  const weeks = context.weeks ?? 12;
  switch (reason) {
    case "game_over":
      return "A partida terminou.";
    case "not_your_turn":
      return "Ainda não é a sua vez.";
    case "event_pending":
      return "Responda o que chegou no começo da semana primeiro.";
    case "wrong_place":
      return `A ${counterName} fica no Terminal.`;
    case "unknown_prank":
      return "Essa pegadinha não existe.";
    case "bad_target":
      return "Escolha outro jogador como alvo.";
    case "shop_closed":
      return `A Banca não vende nada na última semana (vende até a semana ${lastSaleWeek("insurance", weeks)}).`;
    case "close_late":
      return `Fechar lugar só é vendido até a semana ${lastSaleWeek("fechar", weeks)}.`;
    case "already_sent":
      return "Você já mandou a pegadinha desta semana (uma por semana).";
    case "target_hit":
      return `${target} já recebeu uma pegadinha nesta semana.`;
    case "same_target":
      return `Você mirou ${target} na semana passada. Escolha outro alvo agora.`;
    case "leader_immune":
      return `${target} lidera isolado e já foi alvo ${prankLimits.leader.maxStreak} semanas seguidas: imune por agora.`;
    case "target_broke": {
      const min = prankById("mao_leve")?.minCash ?? 0;
      return `${target} tem menos de $${min} em mão: não há o que surrupiar.`;
    }
    case "need_place":
      return "Escolha o lugar a fechar.";
    case "place_protected":
      return "Esse lugar nunca fecha (comida, descanso, banco, agência ou o trabalho do alvo).";
    case "insured":
      return "Você já tem um seguro ativo (um por vez).";
    case "debt_limit":
      return "Com a dívida no teto, a Banca não vende fiado.";
    case "insufficient_money":
      return context.price !== undefined && context.cash !== undefined ? `Falta dinheiro em mão: custa $${context.price} e você tem $${context.cash}.` : "Falta dinheiro em mão.";
    case "insufficient_hours":
      return "Não dá mais tempo esta semana.";
  }
}

/** Como o preço final foi formado (“base $15 + $10 de escalada, em dobro: alvo atrás de você, −$10 do papel”). */
export function priceParts(shop: PrankShop, effect: PrankShopEffect, behind: boolean): string {
  const def = prankById(effect.id);
  if (!def) return "";
  const parts = [`base $${def.price}`];
  if (shop.sentCount > 0) parts.push(`+$${prankLimits.escalation * shop.sentCount} (${shop.sentCount} já ${shop.sentCount === 1 ? "mandada" : "mandadas"})`);
  if (behind) parts.push(`×${prankLimits.behindMultiplier} (alvo atrás de você no placar)`);
  if (shop.roleModifier !== 0) parts.push(`${shop.roleModifier < 0 ? "−" : "+"}$${Math.abs(shop.roleModifier)} do papel`);
  return parts.join(", ");
}

/** Regras da Banca em poucas linhas (aparecem no balcão). */
export function counterRules(): readonly string[] {
  return [
    `Cada compra gasta tempo (${takesTime(prankCounter.hours)}), custa o preço e dá Estresse +${prankCounter.buyerStress} para quem manda (a consciência pesa).`,
    "O efeito vale na próxima semana do alvo, do começo ao fim. O alvo fica sabendo quem mandou.",
    `Uma por semana para cada um, sem repetir o alvo em semanas seguidas. O preço sobe $${prankLimits.escalation} a cada pegadinha sua e dobra contra quem está atrás de você.`,
  ];
}

/** Linha do seguro no balcão. */
export function insuranceLine(shop: PrankShop): string {
  return shop.insurance.insured ? "Seguro ativo: a próxima pegadinha que chegar para você é barrada." : prankInsurance.blurb;
}

/** O que a carta de começo de turno diz sobre o que a pegadinha tirou (ou vai tirar) nesta semana. */
export function hitConsequence(hit: PrankHit, notice: PrankNotice, placeName: PlaceName): string {
  const def = prankById(hit.effect);
  if (!def) return "";
  switch (def.kind) {
    case "stress":
      return `Estresse +${notice.lost.stress} logo cedo.`;
    case "pickpocket":
      return notice.lost.money > 0 ? `Sumiram $${notice.lost.money} da sua mão. O banco ficou intacto.` : "Sua mão estava vazia: nada sumiu.";
    case "fine":
      return `Pague $${def.amount} (mão, depois banco, depois dívida) ou perca parte da semana contestando.`;
    case "tripTax":
      return def.trips === 1 ? "A pegadinha atrasa a 1ª viagem desta semana, em qualquer modo." : `A pegadinha atrasa as ${def.trips} primeiras viagens desta semana, em qualquer modo.`;
    case "slowTrips":
      return "A pegadinha atrasa as viagens a pé desta semana. Ônibus e carro escapam.";
    case "closePlace":
      return `${hit.placeId ? placeName(hit.placeId) : "Um lugar"} está fechado para você nesta semana.`;
  }
}

/** A carta de começo de turno de uma pegadinha recebida (ou barrada pelo seguro). */
export function noticeCard(notice: PrankNotice, nameOf: NameOf, placeName: PlaceName): { readonly title: string; readonly body: string; readonly lines: readonly string[] } {
  const hit = notice.hit;
  const from = nameOf(hit.from);
  const def = prankById(hit.effect);
  if (hit.blocked) {
    return { title: prankText.blockedTitle, body: fill(prankText.blockedBody, { from, effect: prankName(hit.effect) }), lines: [] };
  }
  return {
    title: prankText.hitTitle,
    body: `${from} mandou ${prankName(hit.effect)} para você na Banca do Zoeiro. ${def?.blurb ?? ""}`.trim(),
    lines: [hitConsequence(hit, notice, placeName)],
  };
}

/** Aviso para quem mandou quando o seguro do alvo barrou. */
export function blockedForAttacker(target: string): string {
  return fill(prankText.blockedAttacker, { target });
}

/** Motivo de um lugar fechado para o jogador (ou `null`). */
export function closedReason(player: Pick<PlayerView, "prank" | "job">, placeId: string, nameOf: NameOf): string | null {
  if (closedPlace(player) !== placeId || !player.prank.active) return null;
  return fill(prankText.closedPlace, { from: nameOf(player.prank.active.from) });
}

/** O cartão de pegadinhas do jogador no placar: seguro, efeito da semana e o que mandou e recebeu. */
export interface PrankCardText {
  readonly insured: boolean;
  readonly title: string;
  readonly lines: readonly string[];
}

export function prankCard(view: Pick<GameView, "player" | "week" | "weeks" | "players">, placeName: PlaceName): PrankCardText {
  const prank = view.player.prank;
  const nameOf: NameOf = (index) => view.players[index]?.name ?? `Jogador ${index + 1}`;
  const lines: string[] = [];
  lines.push(prank.insured ? "Seguro de pegadinha: ativo. A próxima que chegar é barrada." : `Seguro de pegadinha: nenhum. Custa $${prankInsurance.price} na ${counterName}, no Terminal.`);
  if (prank.active) {
    const def = prankById(prank.active.effect);
    const extra =
      def?.kind === "tripTax" ? ` (faltam ${prank.active.tripsLeft} ${prank.active.tripsLeft === 1 ? "viagem" : "viagens"})` : def?.kind === "slowTrips" ? (prank.active.hoursLeft > 0 ? " (ainda vale)" : " (já passou)") : def?.kind === "closePlace" && prank.active.placeId ? ` (${placeName(prank.active.placeId)})` : "";
    lines.push(`Nesta semana: ${prankName(prank.active.effect)} de ${nameOf(prank.active.from)}${extra}.`);
  }
  const sentWeek = prank.sent.some((hit) => hit.week === view.week);
  lines.push(sentWeek ? "Você já mandou a pegadinha desta semana." : "Você ainda pode mandar uma pegadinha nesta semana.");
  const received = prank.received.filter((hit) => !hit.blocked).length;
  const blocked = prank.received.filter((hit) => hit.blocked).length;
  lines.push(`Na partida: ${prank.sent.length} ${prank.sent.length === 1 ? "mandada" : "mandadas"}, ${received} ${received === 1 ? "recebida" : "recebidas"}${blocked > 0 ? `, ${blocked} barrada${blocked === 1 ? "" : "s"} pelo seguro` : ""}.`);
  const lost = prank.lost;
  if (lost.money + lost.hours + lost.stress > 0) lines.push(`Perdido com pegadinhas: $${lost.money}${lost.hours > 0 ? ", parte da semana" : ""} e Estresse +${lost.stress}.`);
  return { insured: prank.insured, title: counterName, lines };
}

/** Os lugares que nunca fecham, em texto. */
export function protectedText(placeName: PlaceName): string {
  return `Nunca fecham: ${[...new Set(protectedPlaces.map(placeName))].join(", ")} e o trabalho do alvo.`;
}

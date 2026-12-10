// Texto da prévia de ação. TS puro e testado: os números vêm todos de `actionPreview` (rules/preview.ts); aqui só se
// escreve a frase. Requisito nunca é só ícone: cada linha tem o texto do que é preciso e, faltando, “Falta: …”.
import balance from "../content/balance.json";
import { actionPreview, debtCap, jobById } from "../rules";
import type { ActionPreview, Attribute, GameView, Offer, PreviewOptions, Requirement, Span } from "../rules";
import { placeLabel } from "./describe";
import type { LabelResolver } from "./describe";
import type { HoursPreview } from "./hours";

const FRIDGE_MAX = balance.limits.fridge.max;

/** Prévia da oferta para o jogador projetado (sempre o da vez quando ele pode agir). */
export function previewOf(state: Pick<GameView, "player" | "weather" | "week" | "news">, offer: Offer, options: PreviewOptions = {}): ActionPreview {
  return actionPreview(state.player, state.weather, offer, { week: state.week, news: state.news, ...options });
}

export const attributeNames: Readonly<Record<Attribute, string>> = {
  health: "Saúde",
  education: "Educação",
  happiness: "Felicidade",
  stress: "Estresse",
};

const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n)}`;
const signedMoney = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n)}`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;

/** Faixa de dinheiro: “+$30”, “−$15”, ou, sorteada, “de $0 a $60”. */
export function spanMoney(span: Span): string {
  if (span.min === span.max) return signedMoney(span.min);
  return `de ${money(span.min)} a ${money(span.max)}`;
}

/** Dinheiro da ação em texto curto: “grátis”, “−$30”, “+$30”, ou a faixa quando sorteado (“ganha de $0 a $60”). */
export function previewMoneyText(preview: Pick<ActionPreview, "money">): string {
  const { min, max } = preview.money;
  if (min === max) return min === 0 ? "grátis" : min > 0 ? `ganha ${signedMoney(min)}` : `paga ${money(-min)}`;
  if (min >= 0) return `ganha de ${money(min)} a ${money(max)}`;
  if (max <= 0) return `paga de ${money(-max)} a ${money(-min)}`;
  return `de ${signedMoney(min)} a ${signedMoney(max)}`;
}

/** Tempo em texto curto e sem número (o tempo fica escondido): “sem gastar tempo”, “leva um tempo”, “caminhada + ação”. */
export function previewHoursText(preview: Pick<ActionPreview, "walkHours" | "actionHours" | "trip">): string {
  const how = preview.trip?.mode && preview.trip.mode !== "foot" ? "viagem" : "caminhada";
  if (preview.walkHours > 0 && preview.actionHours > 0) return `leva um tempo · ${how} + ação`;
  if (preview.walkHours > 0) return `leva um tempo · só a ${how}`;
  return preview.actionHours === 0 ? "sem gastar tempo" : "leva um tempo";
}

/** Requisitos que o jogador vê: os de tempo ficam de fora (ele descobre o limite tentando). */
export function visibleRequirements(preview: Pick<ActionPreview, "requirements">): readonly Requirement[] {
  return preview.requirements.filter((item) => item.id !== "hours" && !(item.id === "trip" && item.reason === "insufficient_hours"));
}

/** O primeiro requisito em falta que o jogador vê (a falta de tempo nunca bloqueia antes do toque). */
export function visibleBlocker(preview: Pick<ActionPreview, "requirements">): Requirement | null {
  return visibleRequirements(preview).find((item) => !item.ok) ?? null;
}

/** Um atributo da prévia pronto para mostrar: seta, número com sinal e nome (e o texto falado, sem símbolo). */
export interface EffectItem {
  readonly attribute: Attribute;
  readonly direction: "up" | "down" | "none";
  /** Para cima é bom, exceto no Estresse. */
  readonly tone: "good" | "bad" | "none";
  /** “▲ +6 Saúde”, “▼ −4 Estresse”, “▲ de +0 a +4 Felicidade”, “Felicidade já no limite”. */
  readonly text: string;
  /** “Saúde sobe 6”, “Estresse desce 4”. */
  readonly spoken: string;
}

const spanText = (span: Span) => (span.min === span.max ? signed(span.min) : `de ${signed(span.min)} a ${signed(span.max)}`);

/** Variação dos atributos com seta e número. A seta acompanha sempre o número e o nome (nunca sozinha). */
export function effectItems(preview: Pick<ActionPreview, "attributes">): readonly EffectItem[] {
  return preview.attributes.map(({ attribute, delta, nominal }) => {
    const name = attributeNames[attribute];
    const ref = delta.max !== 0 ? delta.max : delta.min;
    if (ref === 0 && delta.min === 0) {
      return { attribute, direction: "none", tone: "none", text: `${name} já no limite`, spoken: `${name} não muda: já está no limite` };
    }
    const up = ref > 0;
    const good = attribute === "stress" ? !up : up;
    const reduced = delta.min === delta.max && delta.max !== nominal ? " (reduzido)" : "";
    const amount = delta.min === delta.max ? `${Math.abs(delta.max)}` : `de ${Math.abs(delta.min)} a ${Math.abs(delta.max)}`;
    return {
      attribute,
      direction: up ? "up" : "down",
      tone: good ? "good" : "bad",
      text: `${up ? "▲" : "▼"} ${spanText(delta)} ${name}${reduced}`,
      spoken: `${name} ${up ? "sobe" : "desce"} ${amount}${reduced}`,
    };
  });
}

/** Outros efeitos certos da ação (geladeira, refeição, lazer, promoção), em texto. */
export function extraItems(preview: Pick<ActionPreview, "fridge" | "meals" | "leisure" | "promotes"> & Partial<Pick<ActionPreview, "promotion">>): readonly string[] {
  const items: string[] = [];
  if (preview.fridge > 0) items.push(`+${preview.fridge} refeições na geladeira`);
  if (preview.fridge < 0) items.push(`${-preview.fridge} refeição sai da geladeira`);
  if (preview.meals > 0) items.push("conta como refeição da semana");
  if (preview.leisure) items.push("conta como lazer da semana");
  if (preview.promotes) {
    const pay = preview.promotion;
    items.push(pay ? `este turno dá a promoção: $${pay.before} → $${pay.after} por turno` : "este turno dá a promoção");
  }
  return items;
}

/** Texto de um requisito, cumprido ou não. Faltando, começa com “Falta: ”. */
export function requirementText(item: Requirement, offer: Offer, state: Pick<GameView, "player" | "hours">, labelOf?: LabelResolver): string {
  const missing = (text: string) => `Falta: ${text}`;
  const { player } = state;
  switch (item.id) {
    case "trip":
      return missing(
        item.reason === "no_car"
          ? "carro (compre na Revenda de carros)"
          : item.reason === "no_service"
            ? "ônibus neste trecho (vá a pé ou de carro)"
            : item.reason === "debt_limit"
              ? `pagar a tarifa com a dívida no limite ($${debtCap})`
              : item.reason === "place_closed"
                ? "o lugar reabrir (fechado para você por uma pegadinha nesta semana)"
                : "um jeito de chegar até lá",
      );
    case "open":
      return missing("o lugar reabrir (fechado para você por uma pegadinha nesta semana)");
    case "job": {
      const label = jobById(offer.job ?? "")?.label ?? "…";
      return item.ok ? `Emprego de ${label}` : missing(`emprego de ${label} (candidate-se na Agência)`);
    }
    case "notEmployed":
      return "Já é o seu emprego";
    case "education":
      if (item.need === 0) return "Sem exigência: qualquer pessoa pode se candidatar";
      return item.ok
        ? `Educação ${item.need} (você tem ${item.have})`
        : missing(`Educação ${item.need} (você tem ${item.have}, faltam ${item.need - item.have})`);
    case "notOwned":
      if (offer.pet) return "Você já tem um pet (um por vez)";
      if (offer.moves) return "Você já mora aqui";
      if (offer.ticket) return "Você já tem um bilhete guardado (um por vez)";
      return offer.vehicle ? "Você já tem este carro" : "Você já tem este item";
    case "passFree":
      return `Passe ativo (${item.have} semanas): renovar só na última semana`;
    case "petShop":
      return item.ok ? `Venda de pets aberta (semana ${item.have})` : missing("venda de pets aberta (ela já fechou nesta partida)");
    case "petPlace":
      if (item.ok) return player.housing.homeless ? "Cuidar na praça (sem casa)" : `Em casa (${placeLabel(offer.placeId, labelOf)})`;
      return missing(player.housing.homeless ? "estar na praça (sem casa, o cuidado é lá)" : "estar na sua casa");
    case "hasPet":
      return item.ok ? "Você tem um pet" : missing("um pet (adote no Only Patinhas, no Shopping)");
    case "petCared":
      return item.ok ? "Pet ainda não cuidado nesta semana" : missing("a próxima semana (o pet já foi cuidado nesta)");
    case "resident":
      if (item.ok) return `Morar aqui (${placeLabel(offer.placeId, labelOf)})`;
      if (player.housing.homeless) return missing("uma casa (quite o aluguel atrasado no Banco)");
      return missing(offer.placeId === "cobertura" ? "morar na cobertura (mude-se para ela)" : "morar aqui");
    case "rentDue":
      if (item.ok) return "Aluguel vence nesta semana";
      return item.reason === "rent_paid"
        ? "Aluguel desta semana já pago"
        : missing(`semana do vencimento (faltam ${item.have} ${item.have === 1 ? "semana" : "semanas"})`);
    case "weekly":
      return item.ok ? `Uma vez por semana (ainda não feito)` : missing("a próxima semana (vale uma vez por semana)");
    case "renegotiation":
      return item.ok ? "Uma vez por partida (ainda não usada)" : missing("renegociação ainda não usada (vale uma vez por partida)");
    case "hasDebt":
      return item.ok ? `Dívida de $${item.have}` : missing("dívida para renegociar");
    case "fridge":
      if (!item.ok && player.housing.evicted && player.equipment.fridge) return missing("quitar o aluguel atrasado (a geladeira está bloqueada)");
      return item.ok ? "Geladeira" : missing("geladeira (Loja de móveis)");
    case "stock":
      return item.ok
        ? `${item.need} refeição na geladeira (você tem ${item.have})`
        : missing(`comida na geladeira (você tem ${item.have}; compre no Mercado)`);
    case "space":
      return item.ok
        ? `Cabe na geladeira (${player.fridge} de ${FRIDGE_MAX})`
        : missing(`espaço na geladeira (cabem ${item.have}, a cesta tem ${item.need})`);
    case "debt":
      return missing(`dívida abaixo do limite ($${debtCap}): no limite só se compra comida`);
    case "money": {
      const bank = !item.ok && player.bank > 0 ? `; há $${player.bank} no banco` : "";
      return item.ok
        ? `$${item.need} em mão (você tem $${item.have})`
        : missing(`$${item.need} em mão (você tem $${item.have}, faltam $${item.need - item.have}${bank})`);
    }
    case "hours":
      return item.ok ? "Cabe nesta semana" : "Não dá mais tempo esta semana";
  }
}

/** A prévia no formato da barra da semana. */
export function clockPreview(preview: ActionPreview, hoursLeft: number, label: string): HoursPreview {
  const missing = Math.max(0, preview.totalHours - hoursLeft);
  return {
    kind: "action",
    label,
    walk: preview.walkHours,
    action: preview.actionHours,
    total: preview.totalHours,
    mode: preview.trip?.mode ?? "foot",
    missing,
    fits: missing === 0,
  };
}

/** A prévia inteira em uma frase, para leitor de tela (o mesmo conteúdo do que se vê). */
export function previewSpoken(preview: ActionPreview, offer: Offer, state: Pick<GameView, "player" | "hours">, labelOf?: LabelResolver): string {
  const parts: string[] = [];
  const time = preview.totalHours === 0 ? "Não gasta tempo" : preview.walkHours > 0 ? "Leva um tempo (caminhada e ação)" : "Leva um tempo";
  parts.push(`${time}.`);
  parts.push(`Dinheiro: ${previewMoneyText(preview)}.`);
  const effects = effectItems(preview).map((item) => item.spoken);
  const extras = extraItems(preview);
  if (effects.length + extras.length > 0) parts.push(`Efeitos: ${[...effects, ...extras.map((text) => text.replace(" → ", " para "))].join(", ")}.`);
  const reqs = visibleRequirements(preview).map((item) => `${item.ok ? "cumprido" : "não cumprido"}: ${requirementText(item, offer, state, labelOf).replace(/^Falta: /, "")}`);
  if (reqs.length > 0) parts.push(`Requisitos: ${reqs.join("; ")}.`);
  return parts.join(" ");
}


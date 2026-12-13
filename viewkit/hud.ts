// Dados do HUD da cidade: rótulos dos números, emprego com o progresso da promoção, contadores da semana e efeitos
// ativos. TS puro, testado; tudo sai de `PlayerView` (a projeção do próprio jogador) e de content/.
import balance from "../content/balance.json";
import { homelessHealthLoss, housingLabel, jobById, places, rentFine, rentOf, rentStatus, shiftXp, shiftsToPromotion } from "../rules";
import type { PlayerView } from "../rules";
import { townLabelOf } from "./town";

export type HudStatKey = "money" | "health" | "education" | "happiness" | "stress";

/** Nome de cada número do HUD, na ordem em que aparecem. */
export const hudStatLabels: Readonly<Record<HudStatKey, string>> = {
  money: "Dinheiro",
  health: "Saúde",
  education: "Educação",
  happiness: "Felicidade",
  stress: "Estresse",
};

export type WalletKey = "cash" | "bank" | "debt";

/** Nome de cada valor do dinheiro do jogador (o HUD e a ficha os mostram separados, sempre com o rótulo escrito). */
export const walletLabels: Readonly<Record<WalletKey, string>> = { cash: "Mão", bank: "Banco", debt: "Dívida" };

export interface WalletItem {
  readonly key: WalletKey;
  readonly label: string;
  readonly value: number;
  /** “$120”, para o texto visível. */
  readonly text: string;
}

/** Mão, banco e dívida, nesta ordem. */
export function walletItems(player: Pick<PlayerView, WalletKey>): readonly WalletItem[] {
  return (["cash", "bank", "debt"] as const).map((key) => ({ key, label: walletLabels[key], value: player[key], text: `$${player[key]}` }));
}

export type JobStatus =
  | { readonly kind: "none"; readonly text: string }
  | {
      readonly kind: "job";
      /** Cargo atual (nome do emprego). */
      readonly title: string;
      /** Local de trabalho, com o nome que aparece no mapa. */
      readonly place: string;
      readonly promoted: boolean;
      /** Turnos feitos até a promoção (nunca passa do necessário) e quantos ela exige. */
      readonly shifts: number;
      readonly needed: number;
      /** Frase completa, igual à do chip. */
      readonly text: string;
    };

/** O emprego do jogador como o chip do HUD o mostra. */
export function jobStatus(job: PlayerView["job"]): JobStatus {
  const def = job ? jobById(job.jobId) : undefined;
  if (!job || !def) return { kind: "none", text: "Sem emprego · vá à Agência" };
  const place = townLabelOf(def.placeId) ?? places.find((p) => p.id === def.placeId)?.label ?? def.placeId;
  const needed = shiftsToPromotion;
  const shifts = Math.min(needed, Math.floor(job.xp / shiftXp));
  const progress = job.promoted ? "promovido" : `${shifts}/${needed} turnos para promoção`;
  return { kind: "job", title: def.label, place, promoted: job.promoted, shifts, needed, text: `${def.label} · ${place} · ${progress}` };
}

export interface WeekCounters {
  /** Refeições da semana e o mínimo que as regras cobram no fim dela. */
  readonly meals: { readonly count: number; readonly required: number; readonly met: boolean };
  /** Lazer da semana. As regras não pedem um mínimo: `limit` é só até onde ele ainda rende felicidade (`null` = sem limite). */
  readonly leisure: { readonly count: number; readonly limit: number | null };
}

export function weekCounters(player: Pick<PlayerView, "mealsThisWeek" | "leisureThisWeek">): WeekCounters {
  const required = balance.weekEnd.mealsRequired;
  return {
    meals: { count: player.mealsThisWeek, required, met: player.mealsThisWeek >= required },
    leisure: { count: player.leisureThisWeek, limit: balance.gains.leisureLimit },
  };
}

/** Selo do aluguel no HUD: vence esta semana, pago ou atrasado. */
export interface RentBadge {
  readonly status: "due" | "paid" | "late" | "notice" | "homeless";
  /** Texto do selo (VENCE, PAGO, ATRASADO). */
  readonly label: string;
  /** Frase completa (dica e leitor de tela). */
  readonly detail: string;
}

/**
 * O selo do aluguel: na semana do vencimento, “vence” até ser pago em casa (aí “pago”); nas outras semanas, como terminou o
 * último vencimento. Antes do primeiro vencimento não há selo.
 */
export function rentBadge(player: Pick<PlayerView, "housing">, week = 1): RentBadge | null {
  const { homeless, evictionNotice, rentArrears } = player.housing;
  if (homeless) {
    return { status: "homeless", label: "SEM-TETO", detail: `Sem-teto: quite o aluguel atrasado ($${rentArrears}) pagando dívida no Banco para voltar ao Quarto. Até lá, sem descanso em casa e Saúde −${homelessHealthLoss} por semana.` };
  }
  if (evictionNotice > 0) {
    return { status: "notice", label: "DESPEJO", detail: `Aviso de despejo: quite o aluguel atrasado ($${rentArrears}) no Banco ou renegocie a dívida até o fim desta semana.` };
  }
  const status = rentStatus(player.housing);
  const rent = rentOf(player.housing.tier, week);
  const home = housingLabel(player.housing.tier);
  switch (status) {
    case "due":
      return { status, label: "VENCE", detail: `Aluguel do ${home} ($${rent}) vence no fim desta semana. Pague em casa (rápido, sem multa) ou a virada cobra do banco e depois da mão.` };
    case "paid":
      return { status, label: "PAGO", detail: `Aluguel do ${home} pago. O próximo vence em ${player.housing.rentDueIn} ${player.housing.rentDueIn === 1 ? "semana" : "semanas"}.` };
    case "late":
      return { status, label: "ATRASADO", detail: `O último aluguel não foi pago inteiro: a falta virou dívida com multa. O próximo ($${rent}) vence em ${player.housing.rentDueIn} ${player.housing.rentDueIn === 1 ? "semana" : "semanas"}.` };
    default:
      return null;
  }
}

/** Carta do despejo: título e texto do aviso (semana de graça) ou do despejo já feito. */
export function evictionCardText(player: Pick<PlayerView, "housing" | "renegotiations">): { readonly title: string; readonly lines: readonly string[] } {
  const { evicted, homeless, rentArrears } = player.housing;
  const { perGame, freezeWeeks } = balance.bank.renegotiation;
  const renegotiate = player.renegotiations < perGame
    ? `Sem dinheiro? No Banco, “Renegociar dívida” (uma vez por partida) congela os juros por ${freezeWeeks} semanas e cancela o despejo.`
    : "Você já usou a renegociação da dívida nesta partida.";
  const help = "Para se reerguer: descansar na Praça é grátis, o bico na feira (Mercado) paga $15 uma vez por semana e os empregos de Atendente e Repositor não pedem requisito.";
  if (evicted) {
    return {
      title: homeless ? "Você foi despejado" : "Despejo: de volta ao Quarto",
      lines: [
        homeless
          ? `Você está sem-teto: sem descanso em casa e Saúde −${homelessHealthLoss} por semana.`
          : "Você voltou para o Quarto. Os itens de casa (geladeira e camas) ficam bloqueados.",
        `Quite o aluguel atrasado ($${rentArrears}) pagando dívida no Banco para ${homeless ? "voltar ao Quarto e " : ""}desbloquear os itens.`,
        "Seu dinheiro e sua Educação continuam com você.",
        help,
      ],
    };
  }
  return {
    title: "Aviso de despejo",
    lines: [
      `O último aluguel atrasou: $${rentArrears} ficaram em aberto na dívida.`,
      `Quite no Banco (pagar dívida) até o fim desta semana para cancelar o aviso. Se não, ${player.housing.tier === "couch" ? "você fica sem-teto" : "você volta para o Quarto"} e os itens de casa ficam bloqueados até quitar.`,
      renegotiate,
      help,
    ],
  };
}

/** Texto da carta “aluguel vence esta semana”: quanto, como pagar e o que acontece se faltar dinheiro. */
export function rentNoticeLines(player: Pick<PlayerView, "housing">, week = 1): readonly string[] {
  const rent = rentOf(player.housing.tier, week);
  const home = housingLabel(player.housing.tier);
  return [
    `O aluguel do ${home} ($${rent}) vence no fim desta semana.`,
    "Em casa: “Pagar aluguel” é rápido, usa o dinheiro em mão e não tem multa.",
    "Se não pagar em casa, a virada da semana cobra sozinha: primeiro do banco, depois da mão, também sem multa.",
    `Se banco e mão não cobrirem, a falta vira dívida com multa de $${rentFine(rent)}.`,
  ];
}

export type EffectId = "burnout" | "hospital" | "debt" | "eviction" | "homeless";

export interface HudEffect {
  readonly id: EffectId;
  /** Nome curto (tooltip e leitor de tela). */
  readonly label: string;
  /** O que o efeito faz agora. */
  readonly detail: string;
}

/**
 * Efeitos ativos do jogador, só os que existem nas regras: sem-teto ou aviso de despejo (o mais grave primeiro),
 * esgotamento e internação (semana mais curta) e dívida. A dívida vale enquanto há dívida com o banco.
 */
export function activeEffects(player: Pick<PlayerView, "burnoutNext" | "hospitalNext" | "debt"> & Partial<Pick<PlayerView, "housing">>): readonly HudEffect[] {
  const effects: HudEffect[] = [];
  const housing = player.housing;
  if (housing?.homeless) {
    effects.push({ id: "homeless", label: "Sem-teto", detail: `Sem-teto: sem descanso em casa e Saúde −${homelessHealthLoss} por semana. Quite o aluguel atrasado ($${housing.rentArrears}) pagando dívida no Banco para voltar ao Quarto.` });
  } else if (housing && housing.evictionNotice > 0) {
    effects.push({ id: "eviction", label: "Aviso de despejo", detail: `Quite o aluguel atrasado ($${housing.rentArrears}) no Banco ou renegocie a dívida até o fim desta semana.` });
  }
  if (player.hospitalNext) effects.push({ id: "hospital", label: "Internado", detail: "Internação: esta semana é mais curta." });
  if (player.burnoutNext) effects.push({ id: "burnout", label: "Esgotado", detail: "Esgotamento: esta semana é mais curta." });
  if (player.debt > 0) {
    const cap = player.debt >= balance.bank.debtCap ? " A dívida está no limite: só dá para comprar comida e pagar a dívida." : "";
    effects.push({ id: "debt", label: "Em dívida", detail: `Você deve $${player.debt} ao banco; os juros são cobrados na virada da semana.${cap}` });
  }
  return effects;
}

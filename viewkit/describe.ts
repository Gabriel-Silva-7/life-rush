import { busFare, eventById, findOffer, jobById, offerHours, offerPrice, passWeeks, places, shiftPay, sleepLevels, travelQuote } from "../rules";
import type { ActionRejection, Deltas, EquipmentId, EventOption, GameEvent, GameView, Offer, PlayerView, SleepLevel, TravelMode, TravelPayment, WalkRejection } from "../rules";

/** Resolve o nome mostrado na cena (a vista pode renomear lugares, ex.: “Apartamento”). */
export type LabelResolver = (placeId: string) => string | undefined;

function labelFor(placeId: string, custom?: LabelResolver): string {
  return custom?.(placeId) ?? places.find((place) => place.id === placeId)?.label ?? placeId;
}

const attributeNames = { health: "Saúde", education: "Educação", happiness: "Felicidade", stress: "Estresse" } as const;
type AttributeKey = keyof typeof attributeNames;

const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;

export const equipmentNames: Readonly<Record<EquipmentId, string>> = {
  fridge: "geladeira usada",
  bed: "cama simples",
  luxuryBed: "cama luxuosa",
};

const attributeList = (effects: Readonly<Partial<Record<AttributeKey, number>>>) =>
  Object.entries(attributeNames)
    .filter(([key]) => effects[key as AttributeKey])
    .map(([key, name]) => `${signed(effects[key as AttributeKey] as number)} ${name}`)
    .join(", ");

const nextActions = (n: number) => (n === 1 ? "na próxima ação" : `nas próximas ${n} ações`);

/** Texto curto do bônus de tempo de um nível do sono (“−1 h nas próximas 2 ações”). */
export function savingText(level: SleepLevel): string {
  const saving = sleepLevels[level].saving;
  if (!saving) return "sem bônus de tempo";
  return `−${saving.hours} h ${nextActions(saving.charges)} ou caminhadas de mais de 1 h`;
}

/** Efeitos de uma oferta como lista curta de rótulos (“+4 Saúde”, “−8 Estresse”, “+4 na geladeira”). */
export function effectLabels(offer: Offer): string[] {
  const labels: string[] = [];
  if (offer.unlock === "fridge") labels.push("libera o estoque (até 14 refeições)");
  if (offer.unlock === "bed") labels.push(`dorme melhor, ${savingText("simple")}`);
  if (offer.unlock === "luxuryBed") labels.push(`só na cobertura: sono perfeito, ${savingText("luxury")}`);
  if (offer.moves === "nice") labels.push("passa a morar na cobertura");
  if (offer.pass) {
    const rides = Math.round(offerPrice(offer) / busFare);
    labels.push(`${passWeeks} semanas, tarifa $0 no ônibus`, `equivale a ${rides} viagens de $${busFare}`);
    labels.push(`só compensa com mais de ${Math.round(rides / passWeeks)} viagens por semana`);
  }
  if (offer.fridge > 0) labels.push(`${signed(offer.fridge)} refeições na geladeira`);
  if (offer.fridge < 0) labels.push(`${Math.abs(offer.fridge)} refeição da geladeira`);
  if (offer.meals > 0) labels.push("conta como refeição");
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = offer.effects[key as AttributeKey];
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  return labels;
}

/** Rótulos extras de emprego: salário do turno (do jogador, com promoção) ou a exigência da vaga. */
export function jobLabels(offer: Offer, player: Pick<PlayerView, "job">): string[] {
  const job = offer.job ? jobById(offer.job) : undefined;
  if (!job) return [];
  if (offer.kind === "apply") return [`$${job.wage}/h`, `Educação mín. ${job.minEducation}`];
  if (offer.kind === "work") {
    return player.job?.jobId === job.id ? [`+$${shiftPay(player.job, offer.hours)} no turno`] : [`$${job.wage}/h`];
  }
  return [];
}

/** Variações de um conjunto de números como texto curto (“Saúde −4, Estresse +3”). */
function deltaParts(deltas: Pick<Deltas, AttributeKey | "money">, skipMoney = false): string[] {
  const parts: string[] = [];
  if (!skipMoney && deltas.money !== 0) parts.push(`${deltas.money > 0 ? "+" : "−"}$${Math.abs(deltas.money)}`);
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = deltas[key as AttributeKey];
    if (value) parts.push(`${name} ${signed(value)}`);
  }
  return parts;
}

/** Rótulos de uma opção de evento (“−2 h”, “−$10”, “+3 Estresse”). */
export function optionLabels(option: EventOption): string[] {
  const labels: string[] = [];
  if (option.hours) labels.push(`${signed(option.hours)} h`);
  if (option.money) labels.push(`${option.money > 0 ? "+" : "−"}$${Math.abs(option.money)}`);
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = option.effects?.[key as AttributeKey];
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  if (option.leisure) labels.push("conta como lazer");
  return labels;
}

const turnTexts = {
  game_over: "A partida terminou.",
  not_your_turn: "Ainda não é a sua vez.",
  event_pending: "Responda o evento da semana primeiro.",
} as const;

/** Efeitos que o descanso dá hoje (nível do sono do jogador) como rótulos. */
export function sleepEffectLabels(level: SleepLevel): string[] {
  const effects = sleepLevels[level].effects;
  const list = attributeList(effects);
  return [...(list ? list.split(", ") : []), savingText(level)];
}

/**
 * Status do bônus de tempo do sono: o que vale agora. `null` quando não há bônus ativo.
 * Ex.: “Sono: −1 h nas próximas 2 ações ou caminhadas de mais de 1 h (até o fim da semana).”
 */
export function restStatus(player: Pick<PlayerView, "restBonus">): string | null {
  const bonus = player.restBonus;
  if (!bonus) return null;
  const saving = sleepLevels[bonus.level].saving;
  if (!saving) return null;
  const faster = saving.fastWalk ? ", caminhada mais rápida" : "";
  return `Sono (${sleepLevels[bonus.level].label.toLowerCase()}): −${saving.hours} h ${nextActions(bonus.charges)} ou caminhadas de mais de 1 h${faster}, até o fim da semana.`;
}

/** “$90 e 1 h”: custo da geladeira usada, lido do catálogo para o texto nunca divergir. */
function fridgeCostText(): string {
  const offer = findOffer("shopping", "buy_fridge");
  return offer ? `$${offerPrice(offer)} e ${offer.hours} h` : "na Loja de móveis";
}

/** Texto de “como conseguir a geladeira” (apartamento, mercado, cobertura). */
export function fridgeHowTo(): string {
  return `Compre a geladeira usada na Loja de móveis (${fridgeCostText()}) e abasteça no Mercado.`;
}

/** Por que um botão de ação está indisponível (texto para o jogador). */
export function blockerText(reason: ActionRejection, offer: Offer, state: GameView, custom?: LabelResolver): string {
  switch (reason) {
    case "game_over":
    case "not_your_turn":
    case "event_pending":
      return turnTexts[reason];
    case "wrong_place":
      return `Você precisa estar em ${labelFor(offer.placeId, custom)}.`;
    case "already_owned":
      if (offer.ticket) return "Você já tem um bilhete para a próxima viagem de ônibus. Use-o antes de comprar outro.";
      if (offer.vehicle) return "Você já tem este carro. Ele é seu para sempre.";
      return offer.moves ? "Você já mora na cobertura." : "Você já comprou isto. Não dá para comprar de novo.";
    case "pass_active": {
      const weeks = state.player.transport.pass;
      return `Você já tem um passe ativo (${weeks} semanas restantes). Dá para renovar só na última semana de validade (reinicia a duração, não soma).`;
    }
    case "not_resident":
      return offer.placeId === "cobertura"
        ? "Só quem mora na cobertura usa isto. Mude-se para ela."
        : "Você já mora na cobertura: este apartamento ficou para trás.";
    case "no_fridge":
      return offer.fridge > 0
        ? `Você ainda não tem onde guardar comida: sem geladeira não dá para comprar cestas. Compre a geladeira usada na Loja de móveis (${fridgeCostText()}) e volte aqui.`
        : `Preparar e comer precisa de geladeira com comida. ${fridgeHowTo()} Até lá, coma no Restaurante.`;
    case "no_stock":
      return "A geladeira está vazia. Compre refeições no Mercado.";
    case "fridge_full":
      return "Não cabe na geladeira (máximo de 14 refeições).";
    case "insufficient_money":
      return `Faltam $${offerPrice(offer) - state.player.money}.`;
    case "insufficient_hours": {
      const cost = offerHours(state.player, offer);
      return `Faltam ${cost - state.hours} h: custa ${cost} h e restam ${state.hours} h.`;
    }
    case "no_job":
      return `Você precisa do emprego de ${jobById(offer.job ?? "")?.label ?? "…"} para trabalhar aqui. Candidate-se na Agência.`;
    case "already_employed":
      return "Você já tem esse emprego.";
    case "education_required":
      return `Exige Educação ${jobById(offer.job ?? "")?.minEducation ?? 0}; a sua é ${state.player.education}.`;
    case "unknown_action":
      return "Ação desconhecida.";
  }
}

function walkRejectionText(
  reason: WalkRejection,
  to: string,
  state: GameView,
  labelOf: LabelResolver | ((id: string) => string),
  mode: TravelMode = "foot",
  pay?: TravelPayment,
): string {
  const from = places.find((place) => place.id === state.placeId);
  const target = places.find((place) => place.id === to);
  switch (reason) {
    case "unknown_destination":
      return "Destino desconhecido.";
    case "same_place":
      return `Você já está em ${labelOf(to)}.`;
    case "insufficient_hours": {
      const cost = from && target ? travelQuote(state.player, state.weather, from, target, mode, pay).hours : 0;
      return `Horas insuficientes para ir até ${labelOf(to)}: custa ${cost} h e restam ${state.hours} h.`;
    }
    case "unknown_mode":
    case "unknown_payment":
      return "Nada mudou. Modo de viagem ou forma de pagamento desconhecidos.";
    case "no_car":
      return "Nada mudou. Você ainda não tem carro: compre um na Revenda de carros.";
    case "no_service":
      return "Nada mudou. O ônibus só serve trechos longos (3 h ou mais a pé). Vá a pé ou de carro.";
    case "no_pass":
      return "Nada mudou. Você não tem passe ativo: compre no Terminal ou pague a tarifa.";
    case "no_ticket":
      return "Nada mudou. Você não tem bilhete pendente: compre no Terminal ou pague a tarifa na hora.";
    case "insufficient_money": {
      const fare = from && target ? travelQuote(state.player, state.weather, from, target, "bus", "cash").fare : 0;
      return `Nada mudou. Faltam $${Math.max(0, fare - state.player.money)} para a tarifa do ônibus (a pé é sempre grátis).`;
    }
    default:
      return turnTexts[reason];
  }
}

/** Texto do último evento para o HUD (as regras só emitem dados, nunca texto). Só descreve o jogador projetado. */
export function describeEvent(event: GameEvent | undefined, state: GameView, custom?: LabelResolver): string {
  const labelOf = (placeId: string) => labelFor(placeId, custom);
  if (event && "player" in event && event.player !== state.viewer) return "";
  switch (event?.type) {
    case "Walked": {
      const parts: string[] = [];
      if (event.modeSaved) parts.push(`−${event.modeSaved} h ${event.mode === "bus" ? "pelo ônibus" : "pelo carro"}`);
      if (event.saved) parts.push(`−${event.saved} h pelo sono${event.fast ? ", caminhada mais rápida" : ""}`);
      const how = event.mode === "bus" ? " de ônibus" : event.mode === "car" ? " de carro" : "";
      const paid = event.fare ? ` e $${event.fare}` : event.pass ? " (passe ativo, tarifa $0)" : event.ticket ? " (bilhete usado)" : "";
      return `Você foi de ${labelOf(event.from)} para ${labelOf(event.to)}${how}. Custo: ${event.hours} h${paid}${parts.length ? ` (${parts.join(", ")})` : ""}.`;
    }
    case "WalkRejected":
      return walkRejectionText(event.reason, event.to, state, labelOf, event.mode, event.pay);
    case "ActionDone": {
      const offer = findOffer(event.placeId, event.actionId, event.jobId);
      const { deltas } = event;
      // Compras sem tempo (bilhete e passe do Terminal) não mostram "−0 h".
      const parts = event.hours > 0 ? [`−${event.hours} h${event.saved ? ` (−${event.saved} h pelo sono)` : ""}`] : [];
      if (deltas.money !== 0) parts.push(`${deltas.money > 0 ? "+" : "−"}$${Math.abs(deltas.money)}`);
      if (deltas.fridge !== 0) parts.push(`geladeira ${signed(deltas.fridge)} (agora ${state.player.fridge}/14)`);
      parts.push(...deltaParts(deltas, true));
      const promoted = event.promoted ? " Promoção: o salário subiu 25%!" : "";
      const bought = event.unlocked
        ? ` Comprado: ${equipmentNames[event.unlocked]}.`
        : event.vehicle
          ? " Você comprou o carro simples: viagens mais curtas e de graça."
          : event.ticket
            ? " Bilhete guardado para a sua próxima viagem de ônibus."
            : event.pass
              ? ` Passe de ônibus válido por ${event.pass} semanas: tarifa $0 no ônibus.`
              : "";
      const moved = event.moved === "nice" ? " Agora você mora na cobertura." : "";
      const slept = event.sleep
        ? ` Sono: ${sleepLevels[event.sleep.level].label.toLowerCase()}, ${
            event.sleep.charges > 0 ? `${savingText(event.sleep.level)} (${event.sleep.charges} cargas)` : "sem bônus de tempo"
          }.`
        : "";
      return `${offer?.label ?? event.actionId}: ${parts.join(", ")}.${promoted}${bought}${moved}${slept}`;
    }
    case "ActionRejected": {
      const offer = findOffer(event.placeId, event.actionId, event.jobId);
      if (event.reason === "event_pending" || event.reason === "not_your_turn" || event.reason === "game_over") return `Nada mudou. ${turnTexts[event.reason]}`;
      return offer ? `Nada mudou. ${blockerText(event.reason, offer, state, custom)}` : "Ação desconhecida.";
    }
    case "EventChosen": {
      const def = eventById(event.eventId);
      const option = def?.options[event.optionIndex];
      const parts = [...(event.hours ? [`−${event.hours} h`] : []), ...deltaParts(event.deltas)];
      return `${def?.label ?? "Evento"}: ${option?.label ?? ""}${parts.length ? ` (${parts.join(", ")})` : ""}.`;
    }
    case "EventRejected":
      return event.reason === "insufficient_money" ? "Nada mudou. Dinheiro insuficiente para essa opção." : event.reason === "insufficient_hours" ? "Nada mudou. Horas insuficientes para essa opção." : "Nada mudou. Essa resposta não vale agora.";
    case "EndWeekRejected":
      return `Nada mudou. ${turnTexts[event.reason]}`;
    case "TurnEnded":
      return "Você encerrou a sua semana.";
    case "WeekStarted":
      return `Semana ${event.week} iniciada.`;
    case "GameEnded":
      return "Fim de jogo.";
    default:
      return "";
  }
}

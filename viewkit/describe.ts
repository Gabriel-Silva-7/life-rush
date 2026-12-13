import { prankCounter, busFare, debtCap, eventById, findOffer, headlineById, jobById, newsClosed, newsGains, offerCost, offerPrice, optionHours, optionPreview, previewOption, petBuy, petById, passWeeks, places, rentEveryWeeks, roleById, sameBuilding, shiftPay, shiftsToPromotion, sleepLevels, travelQuote } from "../rules";
import { blockedForAttacker, prankBlockerText, prankName } from "./sabotage";
import { SEMANA_CHEIA, TIME_UP, timeUpText } from "./time";
import { carTravelBenefit } from "./travel";
import type { ActionRejection, BankOp, BankRejection, CashLoss, Deltas, EquipmentId, EventOption, EventOutcome, GameEvent, GameView, JobState, Offer, PlayerView, PreviewActor, SleepLevel, WalkRejection } from "../rules";

/** Resolve o nome mostrado na cena (a vista pode renomear lugares, ex.: “Apartamento”). */
export type LabelResolver = (placeId: string) => string | undefined;

function labelFor(placeId: string, custom?: LabelResolver): string {
  return custom?.(placeId) ?? places.find((place) => place.id === placeId)?.label ?? placeId;
}

/** Nome do lugar como o jogador o vê (o da cena, quando a vista o define; senão o dos dados dos lugares). */
export const placeLabel = labelFor;

const attributeNames = { health: "Saúde", education: "Educação", happiness: "Felicidade", stress: "Estresse" } as const;
type AttributeKey = keyof typeof attributeNames;

/** Nome do jogador `index` na partida projetada. */
const playerName = (state: Pick<GameView, "players">, index: number) => state.players[index]?.name ?? `Jogador ${index + 1}`;

/** Por que o lugar está fechado para o jogador (pegadinha Fechar lugar). */
function closedText(state: GameView, placeId: string, labelOf: (id: string) => string): string {
  // Fechado pela manchete do jornal (vale para todos na semana).
  if (newsClosed(state.news, placeId)) return `${headlineById(state.news)?.headline ?? "Lugar fechado"}: ${labelOf(placeId)} não atende nesta semana. Volta ao normal na próxima.`;
  const from = state.player.prank.active?.from;
  return `Fechado para você nesta semana (${labelOf(placeId)}): pegadinha de ${from === undefined ? "alguém" : playerName(state, from)}.`;
}

const signed = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;

export const equipmentNames: Readonly<Record<EquipmentId, string>> = {
  fridge: "geladeira usada",
  bed: "cama simples",
  luxuryBed: "cama luxuosa",
};

const nextActions = (n: number) => (n === 1 ? "a próxima ação" : `as próximas ${n} ações`);

/** Texto curto do bônus de tempo de um nível do sono, sem número nem duração (“o sono encurta as próximas 2 ações”). */
export function savingText(level: SleepLevel): string {
  const saving = sleepLevels[level].saving;
  if (!saving) return "sem bônus de tempo";
  return `o sono encurta ${nextActions(saving.charges)} ou caminhadas`;
}

/**
 * Efeitos de uma oferta como lista curta de rótulos (“+4 Saúde”, “−8 Estresse”, “+4 na geladeira”), já com o que a
 * manchete da semana (`news`) soma.
 */
export function effectLabels(offer: Offer, news: string | null = null): string[] {
  const extra = newsGains(news, offer);
  const labels = offerNotes(offer);
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = (offer.effects[key as AttributeKey] ?? 0) + (extra[key as AttributeKey] ?? 0);
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  return labels;
}

/** O que a oferta faz além de mexer nos atributos (bens, moradia, passe, geladeira, refeição), como rótulos curtos. */
export function offerNotes(offer: Offer): string[] {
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
  return labels;
}

/** Rótulos extras de emprego: salário do turno (do jogador, com promoção). A vaga mostra salário e exigência por conta própria. */
export function jobLabels(offer: Offer, player: Pick<PlayerView, "job">): string[] {
  const job = offer.job ? jobById(offer.job) : undefined;
  if (!job) return [];
  if (offer.kind === "apply") return [];
  if (offer.kind === "work") {
    return player.job?.jobId === job.id ? [`+$${shiftPay(player.job, offer.hours)} no turno`] : [`$${job.wage * offer.hours} por turno`];
  }
  return [];
}

/**
 * Texto da linha do turno para quem tem o emprego: quanto o turno paga agora (já promovido, quando é o caso) e depois da
 * promoção, pela mesma `shiftPay` que paga o turno (sem horas: o tempo fica escondido). Outras ofertas ficam com o texto
 * do catálogo.
 */
export function offerBlurb(offer: Offer, player: Pick<PlayerView, "job">): string {
  const job = player.job;
  const def = offer.job ? jobById(offer.job) : undefined;
  if (offer.kind !== "work" || !def || !job || job.jobId !== def.id) return offer.blurb;
  // O tempo fica escondido: o turno diz quanto paga, sem horas nem salário por hora.
  const head = `Um turno como ${def.label} paga $${shiftPay(job, offer.hours)}`;
  if (job.promoted) return `${head} (já promovido).`;
  return `${head}. Promoção depois de ${shiftsToPromotion} turnos: $${shiftPay({ ...job, promoted: true }, offer.hours)} por turno.`;
}

/** Pagamento de um turno antes → depois da promoção (“$42 → $48 por turno”), pela mesma `shiftPay` da regra. */
export function promotionPayText(job: JobState, hours: number): string {
  return `$${shiftPay({ ...job, promoted: false }, hours)} → $${shiftPay({ ...job, promoted: true }, hours)} por turno`;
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

/** Perda da mão como texto fixo: “−40% da mão (até $200)”; com 100%, só o teto (“até −$45”). */
function cashLossLabel(loss: CashLoss): string {
  if (loss.max === undefined) return `−${loss.percent}% da mão`;
  return loss.percent >= 100 ? `até −$${loss.max}` : `−${loss.percent}% da mão (até $${loss.max})`;
}

/** Dinheiro e atributos fixos de uma opção ou de um desfecho (“−$10”, “+3 Felicidade”), sem saber quem escolhe. */
function staticParts(outcome: EventOutcome): string[] {
  const labels: string[] = [];
  if (outcome.money) labels.push(`${outcome.money > 0 ? "+" : "−"}$${Math.abs(outcome.money)}`);
  if (outcome.cashLoss) labels.push(cashLossLabel(outcome.cashLoss));
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = outcome.effects?.[key as AttributeKey];
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  return labels;
}

/** Dinheiro e atributos que mudam de verdade (“−$48”, “+6 Estresse”). */
function realParts(deltas: Deltas): string[] {
  const labels: string[] = [];
  if (deltas.money) labels.push(`${deltas.money > 0 ? "+" : "−"}$${Math.abs(deltas.money)}`);
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = deltas[key as AttributeKey];
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  return labels;
}

/**
 * Rótulos de uma opção de evento (“perde parte da semana”, “−$10”, “+3 Estresse”). O tempo vai sem número. Com o
 * jogador, os números são os que a regra aplica a ele (`optionPreview`: perda da mão já calculada, ganhos reduzidos na
 * faixa alta, limites); sem ele, os do catálogo. Numa opção com sorteio, dinheiro e atributos ficam nas faixas de
 * `optionOdds`.
 */
export function optionLabels(option: EventOption, player?: PreviewActor): string[] {
  const labels: string[] = [];
  const hours = optionHours(option);
  if (hours < 0) labels.push("perde parte da semana");
  else if (hours > 0) labels.push("ganha um tempinho na semana");
  if (!option.risk && player) {
    const { deltas } = optionPreview(player, option);
    const loss = option.cashLoss;
    const lossNote = loss?.max === undefined
      ? ""
      : loss.percent >= 100 ? ` (até $${loss.max})` : ` (${loss.percent}% da mão, até $${loss.max})`;
    if (deltas.money) labels.push(`${deltas.money > 0 ? "+" : "−"}$${Math.abs(deltas.money)}${lossNote}`);
    for (const [key, name] of Object.entries(attributeNames)) {
      const nominal = option.effects?.[key as AttributeKey] ?? 0;
      const value = deltas[key as AttributeKey];
      if (value) labels.push(`${signed(value)} ${name}${value !== nominal ? " (reduzido)" : ""}`);
      else if (nominal) labels.push(`${name} já no limite`);
    }
  } else if (!option.risk) {
    labels.push(...staticParts(option));
  }
  if (option.meals) labels.push(`+${option.meals} ${option.meals === 1 ? "refeição" : "refeições"}`);
  if (option.leisure) labels.push("conta como lazer");
  return labels;
}

/**
 * Faixas de uma opção com sorteio, com a chance de cada uma (“50%: −$18”, “50%: −$72”). Com `player`, os valores que a
 * escolha aplicaria agora. Vazio numa opção sem sorteio.
 */
export function optionOdds(option: EventOption, player?: PreviewActor): string[] {
  const risk = option.risk;
  if (!risk) return [];
  const text = (parts: string[]) => (parts.length ? parts.join(", ") : "nada muda");
  if (player) return previewOption(player, option).outcomes.map((outcome) => `${outcome.chance}%: ${text(realParts(outcome.deltas))}`);
  const base: EventOutcome = { money: option.money, cashLoss: option.cashLoss, effects: option.effects };
  const merge = (outcome: EventOutcome) => [...staticParts(base), ...staticParts(outcome)];
  return [`${risk.chance}%: ${text(merge(risk.success))}`, `${100 - risk.chance}%: ${text(merge(risk.failure))}`];
}

const turnTexts = {
  game_over: "A partida terminou.",
  not_your_turn: "Ainda não é a sua vez.",
  event_pending: "Responda o evento da semana primeiro.",
} as const;

/**
 * Status do bônus de tempo do sono: o que vale agora. `null` quando não há bônus ativo.
 * Ex.: “Sono: −1 h nas próximas 2 ações ou caminhadas de mais de 1 h (até o fim da semana).”
 */
export function restStatus(player: Pick<PlayerView, "restBonus">): string | null {
  const bonus = player.restBonus;
  if (!bonus) return null;
  const saving = sleepLevels[bonus.level].saving;
  if (!saving) return null;
  const faster = "";
  return `Sono (${sleepLevels[bonus.level].label.toLowerCase()}): o sono encurta ${nextActions(bonus.charges)} ou caminhadas${faster}, até o fim da semana.`;
}

/** “$90 e 1 h”: custo da geladeira usada, lido do catálogo para o texto nunca divergir. */
function fridgeCostText(): string {
  const offer = findOffer("shopping", "buy_fridge");
  return offer ? `$${offerPrice(offer)}` : "na Loja de móveis";
}

/** Texto de “como conseguir a geladeira” (apartamento, mercado, cobertura). */
export function fridgeHowTo(): string {
  return `Compre a geladeira usada na Loja de móveis (${fridgeCostText()}) e abasteça no Mercado.`;
}

/** Lembra de sacar quando o dinheiro que falta na mão existe no banco. */
const bankHint = (player: Pick<PlayerView, "bank">) => (player.bank > 0 ? ` Você tem $${player.bank} no banco: saque antes.` : "");

/** Com a dívida no teto, o que ainda se pode fazer. */
export const debtLimitText = `A dívida está no limite ($${debtCap}): só dá para comprar comida e pagar a dívida no banco.`;

const bankVerbs: Readonly<Record<BankOp, string>> = { deposit: "Depositar", withdraw: "Sacar", borrow: "Pegar empréstimo", repay: "Pagar dívida" };
export const bankOpLabels = bankVerbs;

/** Por que uma operação do banco não vale agora (texto para o jogador). */
export function bankBlockerText(reason: BankRejection, op: BankOp, state: GameView, custom?: LabelResolver): string {
  const { player } = state;
  switch (reason) {
    case "game_over":
    case "not_your_turn":
    case "event_pending":
      return turnTexts[reason];
    case "unknown_op":
      return "Operação desconhecida.";
    case "wrong_place":
      return `Você precisa estar em ${labelFor("banco", custom)}.`;
    case "invalid_amount":
      return "Digite um valor inteiro maior que zero.";
    case "insufficient_money":
      return op === "repay" ? `Falta dinheiro em mão para pagar: você tem $${player.cash}.` : `Falta dinheiro em mão: você tem $${player.cash}.`;
    case "insufficient_bank":
      return `Falta dinheiro no banco: você tem $${player.bank} guardados.`;
    case "debt_cap":
      return player.debt >= debtCap ? debtLimitText : `Esse valor passa do limite da dívida: ainda dá para pedir $${Math.max(0, debtCap - player.debt)}.`;
    case "exceeds_debt":
      return player.debt === 0 ? "Você não tem dívida." : `Você deve $${player.debt}: não dá para pagar mais que isso.`;
    case "insufficient_hours":
      return timeUpText(state);
  }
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
      if (offer.pet) return "Você já tem um pet. É um por vez.";
      return offer.moves ? "Você já mora na cobertura." : "Você já comprou isto. Não dá para comprar de novo.";
    case "pass_active": {
      const weeks = state.player.transport.pass;
      return `Você já tem um passe ativo (${weeks} semanas restantes). Dá para renovar só na última semana de validade (reinicia a duração, não soma).`;
    }
    case "not_resident":
      if (offer.petCare) return "Cuide do pet na casa em que você mora.";
      return offer.placeId === "cobertura"
        ? "Só quem mora na cobertura usa isto. Mude-se para ela."
        : "Você já mora na cobertura: este apartamento ficou para trás.";
    case "no_fridge":
      return offer.fridge > 0
        ? `Você ainda não tem onde guardar comida: sem geladeira não dá para comprar cestas. Compre a geladeira usada na Loja de móveis (${fridgeCostText()}) e volte aqui.`
        : `Preparar e comer precisa de geladeira com comida. ${fridgeHowTo()} Até lá, coma na Lanchonete.`;
    case "no_stock":
      return "A geladeira está vazia. Compre refeições no Mercado.";
    case "fridge_full":
      return "Não cabe na geladeira (máximo de 14 refeições).";
    case "insufficient_money":
      return offer.rent
        ? `Falta dinheiro em mão: faltam $${offerPrice(offer, state.player, state.news, state.week) - state.player.cash}. Sem pagar aqui, a virada da semana cobra do banco e depois da mão; o que faltar vira dívida com multa.`
        : `Falta dinheiro em mão: faltam $${offerCost(state.player, offer, state.news, state.week) - state.player.cash}.${bankHint(state.player)}`;
    case "debt_limit":
      return debtLimitText;
    case "insufficient_hours":
      return timeUpText(state);
    case "no_job":
      return `Você precisa do emprego de ${jobById(offer.job ?? "")?.label ?? "…"} para trabalhar aqui. Candidate-se na Agência.`;
    case "already_employed":
      return "Você já tem esse emprego.";
    case "education_required":
      return `Precisa de Educação ${jobById(offer.job ?? "")?.minEducation ?? 0}; a sua é ${state.player.education}.`;
    case "no_pet":
      return "Você ainda não tem pet. Adote um no balcão Only Patinhas, na Loja de móveis.";
    case "pet_cared":
      return "O pet já foi cuidado nesta semana.";
    case "pet_closed":
      return `As adoções do Only Patinhas vão só até a semana ${petBuy.lastWeek}.`;
    case "place_closed":
      return closedText(state, offer.placeId, (id) => labelFor(id, custom));
    case "unknown_action":
      return "Ação desconhecida.";
    case "rent_not_due":
      return `O aluguel só pode ser pago na semana em que vence (a cada ${rentEveryWeeks} semanas). Faltam ${state.player.housing.rentDueIn} semanas.`;
    case "rent_paid":
      return "O aluguel desta semana já está pago.";
    case "weekly_limit":
      return "Já feito nesta semana: vale uma vez por semana.";
    case "already_renegotiated":
      return "Você já renegociou a dívida nesta partida (vale uma vez).";
    case "no_debt":
      return "Você não tem dívida para renegociar.";
  }
}

function walkRejectionText(
  reason: WalkRejection,
  to: string,
  state: GameView,
  labelOf: LabelResolver | ((id: string) => string),
): string {
  const from = places.find((place) => place.id === state.placeId);
  const target = places.find((place) => place.id === to);
  switch (reason) {
    case "unknown_destination":
      return "Destino desconhecido.";
    case "same_place":
      return `Você já está em ${labelOf(to)}.`;
    case "place_closed":
      return `Nada mudou. ${closedText(state, to, (id) => labelOf(id) ?? labelFor(id))}`;
    case "insufficient_hours":
      return timeUpText(state);
    case "unknown_mode":
    case "unknown_payment":
      return "Nada mudou. Modo de viagem ou forma de pagamento desconhecidos.";
    case "no_car":
      return "Nada mudou. Você ainda não tem carro: compre um na Revenda de carros.";
    case "no_service":
      if (from && target && sameBuilding(from, target)) return "Nada mudou. No mesmo prédio não há ônibus nem carro: use o elevador.";
      return "Nada mudou. O ônibus não serve este trecho. Vá a pé ou de carro.";
    case "no_pass":
      return "Nada mudou. Você não tem passe ativo: compre no Terminal ou pague a tarifa.";
    case "no_ticket":
      return "Nada mudou. Você não tem bilhete pendente: compre no Terminal ou pague a tarifa na hora.";
    case "insufficient_money": {
      const fare = from && target ? travelQuote(state.player, state.weather, from, target, "bus", "cash", state.news).fare : 0;
      return `Nada mudou. Falta dinheiro em mão: faltam $${Math.max(0, fare - state.player.cash)} para a tarifa do ônibus (a pé é sempre grátis).`;
    }
    case "debt_limit":
      return `Nada mudou. ${debtLimitText}`;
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
      if (event.sameBuilding) return `Você foi de ${labelOf(event.from)} para ${labelOf(event.to)}, no mesmo prédio. Sem custo de deslocamento.`;
      const parts: string[] = [];
      if (event.modeSaved) parts.push(`${event.mode === "bus" ? "o ônibus" : "o carro"} encurtou o caminho`);
      if (event.saved) parts.push("o sono encurtou");
      if (event.petSaved) parts.push("o passeio com o cachorro encurtou");
      if (event.prankHours) parts.push(`atrasado pela pegadinha${state.player.prank.active ? ` de ${playerName(state, state.player.prank.active.from)}` : ""}`);
      const how = event.mode === "bus" ? " de ônibus" : event.mode === "car" ? " de carro" : "";
      const paid = event.fare ? ` e $${event.fare}` : event.pass ? " (passe ativo, tarifa $0)" : event.ticket ? " (bilhete usado)" : "";
      const cost = event.fare ? ` Custo: $${event.fare}.` : "";
      const note = paid && !event.fare ? paid : "";
      return `Você foi de ${labelOf(event.from)} para ${labelOf(event.to)}${how}${note}${parts.length ? ` (${parts.join(", ")})` : ""}.${cost}`;
    }
    case "WalkRejected":
      return walkRejectionText(event.reason, event.to, state, labelOf);
    case "ActionDone": {
      const offer = findOffer(event.placeId, event.actionId, event.jobId);
      const { deltas } = event;
      // O tempo fica escondido: só se diz quando o sono deixou a ação mais rápida.
      const parts = event.saved ? ["o sono encurtou"] : [];
      if (deltas.money !== 0) parts.push(`${deltas.money > 0 ? "+" : "−"}$${Math.abs(deltas.money)}`);
      if (deltas.fridge !== 0) parts.push(`geladeira ${signed(deltas.fridge)} (agora ${state.player.fridge}/14)`);
      parts.push(...deltaParts(deltas, true));
      const promoted = event.promoted
        ? state.player.job && offer
          ? ` Promoção! Pagamento do turno: ${promotionPayText(state.player.job, offer.hours)}.`
          : " Promoção!"
        : "";
      const bought = event.unlocked
        ? ` Comprado: ${equipmentNames[event.unlocked]}.`
        : event.vehicle
          ? ` Você comprou o carro simples. ${carTravelBenefit}`
          : event.ticket
            ? " Bilhete guardado para a sua próxima viagem de ônibus."
            : event.pass
              ? ` Passe de ônibus válido por ${event.pass} semanas: tarifa $0 no ônibus.`
              : event.pet
                ? ` Pet adotado: ${petById(event.pet)?.label ?? event.pet}. Esta semana já conta como cuidada. A partir da próxima, use “Cuidar do pet” em casa ou na praça se estiver sem moradia.`
                : event.petCared
                  ? " Pet cuidado nesta semana: o humor volta ao máximo na virada."
                  : "";
      const moved = event.moved === "nice" ? " Agora você mora na cobertura." : offer?.rent ? " Aluguel pago, sem multa." : "";
      const slept = event.sleep
        ? ` Sono: ${sleepLevels[event.sleep.level].label.toLowerCase()}, ${
            event.sleep.charges > 0 ? `${savingText(event.sleep.level)} (${event.sleep.charges} cargas)` : "sem bônus de tempo"
          }.`
        : "";
      return `${offer?.label ?? event.actionId}${parts.length ? `: ${parts.join(", ")}` : ""}.${promoted}${bought}${moved}${slept}`;
    }
    case "ActionRejected": {
      const offer = findOffer(event.placeId, event.actionId, event.jobId);
      if (event.reason === "event_pending" || event.reason === "not_your_turn" || event.reason === "game_over") return `Nada mudou. ${turnTexts[event.reason]}`;
      if (event.reason === "insufficient_hours") return timeUpText(state);
      return offer ? `Nada mudou. ${blockerText(event.reason, offer, state, custom)}` : "Ação desconhecida.";
    }
    case "EventChosen": {
      const def = eventById(event.eventId);
      const option = def?.options[event.optionIndex];
      const time = event.hours > 0 ? ["perde parte da semana"] : event.hours < 0 ? ["ganha um tempinho na semana"] : [];
      const parts = [...time, ...deltaParts(event.deltas)];
      const luck = event.lucky === undefined ? "" : event.lucky ? " Deu certo." : " Não deu certo.";
      return `${def?.label ?? "Evento"}: ${option?.label ?? ""}${parts.length ? ` (${parts.join(", ")})` : ""}.${luck}`;
    }
    case "BankDone": {
      const where = labelOf("banco");
      const amount = `$${event.amount}`;
      const after = `Mão $${event.cash}, banco $${event.bank}, dívida $${event.debt}.`;
      const said: Record<BankOp, string> = {
        deposit: `Você depositou ${amount} em ${where}.`,
        withdraw: `Você sacou ${amount} de ${where}.`,
        borrow: `Você pegou ${amount} de empréstimo em ${where}.`,
        repay: `Você pagou ${amount} da dívida em ${where}.`,
      };
      const time = event.hours > 0 ? "" : " Grátis nesta visita.";
      return `${said[event.op]}${time} ${after}`;
    }
    case "BankRejected":
      return event.reason === "insufficient_hours" ? timeUpText(state) : `Nada mudou. ${bankBlockerText(event.reason, event.op, state, custom)}`;
    case "EventRejected":
      return event.reason === "insufficient_money" ? "Nada mudou. Falta dinheiro em mão para essa opção." : event.reason === "insufficient_hours" ? `Nada mudou. ${TIME_UP}` : "Nada mudou. Essa resposta não vale agora.";
    case "EndWeekRejected":
      return `Nada mudou. ${turnTexts[event.reason]}`;
    case "RoleChosen":
      return `Seu papel: ${roleById(event.roleId)?.label ?? event.roleId}.`;
    case "RoleRejected":
      return event.reason === "already_chosen" ? "Nada mudou. Você já escolheu seu papel." : event.reason === "unknown_role" ? "Nada mudou. Esse papel não foi oferecido a você." : `Nada mudou. ${turnTexts[event.reason]}`;
    case "PrankSent": {
      const target = playerName(state, event.target);
      const where = event.placeId ? ` (${labelOf(event.placeId)})` : "";
      const cost = `−$${event.price}, Estresse +${prankCounter.buyerStress}`;
      if (event.blocked) return `${prankName(event.effect)}${where} para ${target}: ${cost}. ${blockedForAttacker(target)}`;
      return `${prankName(event.effect)}${where} encomendado para ${target}: ${cost}. Vale na próxima semana de ${target}.`;
    }
    case "PrankRejected":
      if (event.reason === "insufficient_hours") return timeUpText(state);
      return `Nada mudou. ${prankBlockerText(event.reason, { target: playerName(state, event.target), weeks: state.weeks, cash: state.player.cash, hours: state.hours })}`;
    case "InsuranceBought":
      return `Seguro de pegadinha ativo: −$${event.price}. A próxima pegadinha que chegar para você é barrada.`;
    case "InsuranceRejected":
      if (event.reason === "insufficient_hours") return timeUpText(state);
      return `Nada mudou. ${prankBlockerText(event.reason, { weeks: state.weeks, cash: state.player.cash, hours: state.hours })}`;
    case "FineResolved":
      return event.paid > 0 ? `Multa paga: −$${event.paid}. Pelo menos o assobio está quitado.` : "Multa contestada: você perdeu parte da semana na fila do guichê. Valeu a pena (talvez).";
    case "FineRejected":
      return event.reason === "no_fine" ? "Nada mudou. Não há multa para decidir." : `Nada mudou. ${turnTexts[event.reason]}`;
    case "RentNoticeRejected":
      return event.reason === "no_notice" ? "" : `Nada mudou. ${turnTexts[event.reason]}`;
    case "TurnEnded":
      return event.auto ? SEMANA_CHEIA : "Você encerrou a sua semana.";
    case "WeekStarted":
      return `Semana ${event.week} iniciada.`;
    case "GameEnded":
      return "Fim de jogo.";
    default:
      return "";
  }
}

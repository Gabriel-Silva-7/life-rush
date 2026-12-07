import { bankHours, prankCounter, busFare, debtCap, eventById, findOffer, headlineById, jobById, newsClosed, newsGains, offerCost, offerHours, offerPrice, petBuy, petById, passWeeks, places, rentEveryWeeks, roleById, sameBuilding, shiftPay, sleepLevels, travelQuote } from "../rules";
import { blockedForAttacker, prankBlockerText, prankName } from "./sabotage";
import type { ActionRejection, BankOp, BankRejection, Deltas, EquipmentId, EventOption, GameEvent, GameView, Offer, PlayerView, SleepLevel, TravelMode, TravelPayment, WalkRejection } from "../rules";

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

const nextActions = (n: number) => (n === 1 ? "na próxima ação" : `nas próximas ${n} ações`);

/** Texto curto do bônus de tempo de um nível do sono (“−1 h nas próximas 2 ações”). */
export function savingText(level: SleepLevel): string {
  const saving = sleepLevels[level].saving;
  if (!saving) return "sem bônus de tempo";
  return `−${saving.hours} h ${nextActions(saving.charges)} ou caminhadas de mais de 1 h`;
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
  if (option.cashLoss) labels.push(`−${option.cashLoss.percent}% da mão (até $${option.cashLoss.max})`);
  for (const [key, name] of Object.entries(attributeNames)) {
    const value = option.effects?.[key as AttributeKey];
    if (value) labels.push(`${signed(value)} ${name}`);
  }
  if (option.meals) labels.push(`+${option.meals} ${option.meals === 1 ? "refeição" : "refeições"}`);
  if (option.leisure) labels.push("conta como lazer");
  return labels;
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
      return `Falta tempo: a operação custa ${bankHours(player)} h e restam ${state.hours} h.`;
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
        ? `Falta dinheiro em mão: faltam $${offerPrice(offer, state.player) - state.player.cash}. Sem pagar aqui, a virada da semana cobra do banco e depois da mão; o que faltar vira dívida com multa.`
        : `Falta dinheiro em mão: faltam $${offerCost(state.player, offer, state.news) - state.player.cash}.${bankHint(state.player)}`;
    case "debt_limit":
      return debtLimitText;
    case "insufficient_hours": {
      const cost = offerHours(state.player, offer);
      return `Faltam ${cost - state.hours} h: custa ${cost} h e restam ${state.hours} h.`;
    }
    case "no_job":
      return `Você precisa do emprego de ${jobById(offer.job ?? "")?.label ?? "…"} para trabalhar aqui. Candidate-se na Agência.`;
    case "already_employed":
      return "Você já tem esse emprego.";
    case "education_required":
      return `Precisa de Educação ${jobById(offer.job ?? "")?.minEducation ?? 0}; a sua é ${state.player.education}.`;
    case "no_pet":
      return "Você ainda não tem pet. Adote um no balcão Only Patinhas, no Shopping.";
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
    case "place_closed":
      return `Nada mudou. ${closedText(state, to, (id) => labelOf(id) ?? labelFor(id))}`;
    case "insufficient_hours": {
      const cost = from && target ? travelQuote(state.player, state.weather, from, target, mode, pay, state.news).hours : 0;
      return `Horas insuficientes para ir até ${labelOf(to)}: custa ${cost} h e restam ${state.hours} h.`;
    }
    case "unknown_mode":
    case "unknown_payment":
      return "Nada mudou. Modo de viagem ou forma de pagamento desconhecidos.";
    case "no_car":
      return "Nada mudou. Você ainda não tem carro: compre um na Revenda de carros.";
    case "no_service":
      if (from && target && sameBuilding(from, target)) return "Nada mudou. No mesmo prédio não há ônibus nem carro: use o elevador.";
      return "Nada mudou. O ônibus só serve trechos longos (3 h ou mais a pé). Vá a pé ou de carro.";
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
      if (event.modeSaved) parts.push(`−${event.modeSaved} h ${event.mode === "bus" ? "pelo ônibus" : "pelo carro"}`);
      if (event.saved) parts.push(`−${event.saved} h pelo sono${event.fast ? ", caminhada mais rápida" : ""}`);
      if (event.petSaved) parts.push(`−${event.petSaved} h pelo passeio com o cachorro`);
      if (event.prankHours) parts.push(`+${event.prankHours} h pela pegadinha${state.player.prank.active ? ` de ${playerName(state, state.player.prank.active.from)}` : ""}`);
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
              : event.pet
                ? ` Pet adotado: ${petById(event.pet)?.label ?? event.pet}. Esta semana já conta como cuidada; cuide em casa a partir da próxima.`
                : event.petCared
                  ? " Pet cuidado nesta semana: o humor volta ao máximo na virada."
                  : "";
      const moved = event.moved === "nice" ? " Agora você mora na cobertura." : offer?.rent ? " Aluguel pago, sem multa." : "";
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
      const time = event.hours > 0 ? `−${event.hours} h` : "Grátis nesta visita";
      return `${said[event.op]} ${time}. ${after}`;
    }
    case "BankRejected":
      return `Nada mudou. ${bankBlockerText(event.reason, event.op, state, custom)}`;
    case "EventRejected":
      return event.reason === "insufficient_money" ? "Nada mudou. Falta dinheiro em mão para essa opção." : event.reason === "insufficient_hours" ? "Nada mudou. Horas insuficientes para essa opção." : "Nada mudou. Essa resposta não vale agora.";
    case "EndWeekRejected":
      return `Nada mudou. ${turnTexts[event.reason]}`;
    case "RoleChosen":
      return `Seu papel: ${roleById(event.roleId)?.label ?? event.roleId}.`;
    case "RoleRejected":
      return event.reason === "already_chosen" ? "Nada mudou. Você já escolheu seu papel." : event.reason === "unknown_role" ? "Nada mudou. Esse papel não foi oferecido a você." : `Nada mudou. ${turnTexts[event.reason]}`;
    case "PrankSent": {
      const target = playerName(state, event.target);
      const where = event.placeId ? ` (${labelOf(event.placeId)})` : "";
      const cost = `−${event.hours} h, −$${event.price}, Estresse +${prankCounter.buyerStress}`;
      if (event.blocked) return `${prankName(event.effect)}${where} para ${target}: ${cost}. ${blockedForAttacker(target)}`;
      return `${prankName(event.effect)}${where} encomendado para ${target}: ${cost}. Vale na próxima semana de ${target}.`;
    }
    case "PrankRejected":
      return `Nada mudou. ${prankBlockerText(event.reason, { target: playerName(state, event.target), weeks: state.weeks, cash: state.player.cash, hours: state.hours })}`;
    case "InsuranceBought":
      return `Seguro de pegadinha ativo: −${event.hours} h, −$${event.price}. A próxima pegadinha que chegar para você é barrada.`;
    case "InsuranceRejected":
      return `Nada mudou. ${prankBlockerText(event.reason, { weeks: state.weeks, cash: state.player.cash, hours: state.hours })}`;
    case "FineResolved":
      return event.paid > 0 ? `Multa paga: −$${event.paid}. Pelo menos o assobio está quitado.` : `Multa contestada: −${event.hours} h na fila do guichê. Valeu a pena (talvez).`;
    case "FineRejected":
      return event.reason === "no_fine" ? "Nada mudou. Não há multa para decidir." : `Nada mudou. ${turnTexts[event.reason]}`;
    case "RentNoticeRejected":
      return event.reason === "no_notice" ? "" : `Nada mudou. ${turnTexts[event.reason]}`;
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

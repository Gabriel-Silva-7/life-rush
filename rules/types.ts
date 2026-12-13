export type Attribute = "health" | "education" | "happiness" | "stress";
export type HousingTier = "couch" | "cheap" | "nice";
export type ObjectiveId = "sage" | "bonvivant" | "saver";
export type WeatherId = "normal" | "rain";
export type PlayerKind = "human" | "bot";
export type Phase = "playing" | "ended";
/** Papéis (ver content/roles.json). */
export type RoleId = "concurseiro" | "sossegado" | "faz_tudo" | "pe_de_meia" | "agitador";

/** Pets (ver content/pets.json). */
export type PetId = "gato" | "cachorro" | "calopsita" | "tartaruga";

/**
 * Pet do jogador. `id` é o pet de agora (`null` = nenhum). O humor vai de 0 ao máximo; `points` são os pontos de Pet
 * já ganhos na partida (de todos os pets que o jogador teve), até o teto da categoria.
 */
export interface PetState {
  readonly id: PetId | null;
  readonly mood: number;
  /** Semana da compra do pet de agora (0 sem pet). A semana da compra conta como cuidada. */
  readonly boughtWeek: number;
  /** O pet já foi cuidado nesta semana. */
  readonly cared: boolean;
  /** O jogador já fez uma viagem a pé nesta semana (perk do cachorro: só a 1ª viagem a pé). */
  readonly footWalked: boolean;
  readonly points: number;
  /** Pets que foram morar com a vizinha, na ordem. */
  readonly gone: readonly PetId[];
}

/** O que aconteceu com o pet de um jogador na virada da semana. */
export interface PetWeekReport {
  readonly id: PetId;
  readonly moodBefore: number;
  /** Humor depois da virada (0 quando o pet foi embora). */
  readonly mood: number;
  /** A semana contou como cuidada (cuidado feito ou semana da compra). */
  readonly cared: boolean;
  /** Pontos ganhos nesta virada (já com o teto). */
  readonly points: number;
  /** Foi morar com a vizinha nesta virada. */
  readonly left: boolean;
  /** Estresse somado pela ida do pet (0 se ficou). */
  readonly leaveStress: number;
  /** Variações dos atributos pelo perk (já com a faixa alta, o teto passivo e o clamp). */
  readonly perk: Readonly<Partial<Record<Attribute, number>>>;
}

/** Pegadinhas da Banca do Zoeiro (ver content/sabotage.json). */
export type PrankId = "trote" | "chiclete" | "lentidao" | "multa" | "mao_leve" | "fechar";

/** Uma pegadinha comprada: fica no histórico de quem mandou (`sent`) e de quem recebeu (`received`). */
export interface PrankHit {
  /** Semana da compra. O efeito vale na semana seguinte do alvo. */
  readonly week: number;
  readonly from: number;
  readonly to: number;
  readonly effect: PrankId;
  /** Lugar fechado (só em Fechar lugar). */
  readonly placeId: string | null;
  /** Preço final pago por quem mandou. */
  readonly price: number;
  /** Barrada pelo seguro do alvo (quem mandou paga mesmo assim; conta nos limites dos dois). */
  readonly blocked: boolean;
  /** O alvo era o líder isolado do placar na compra (limite do líder). */
  readonly leader: boolean;
}

/** O que uma pegadinha tirou do alvo: dinheiro, horas e Estresse a mais. */
export interface PrankLoss {
  readonly money: number;
  readonly hours: number;
  readonly stress: number;
}

/** Efeito que vale nesta semana do jogador (aberto na virada). */
export interface PrankActive {
  readonly effect: PrankId;
  readonly from: number;
  readonly placeId: string | null;
  /** Viagens que ainda pagam a hora a mais (Chiclete no tênis). */
  readonly tripsLeft: number;
  /** Horas a mais que ainda podem ser cobradas nas viagens (Lentidão). */
  readonly hoursLeft: number;
}

/** Carta de começo de turno: a pegadinha que chegou (ou foi barrada pelo seguro) e o que ela tirou na abertura. */
export interface PrankNotice {
  readonly hit: PrankHit;
  readonly lost: PrankLoss;
}

/**
 * Pegadinhas de um jogador. `sent` e `received` são os históricos da partida (servem aos limites); `active` é o efeito
 * desta semana; `fineDue` trava o turno até o jogador decidir a Multa-surpresa; `notices` são as cartas de começo de
 * turno (somem quando o jogador as dispensa ou na virada); `lost` e `spent` são totais da partida; `visits` conta as
 * chegadas a cada lugar nesta semana e na anterior (só para os bots escolherem o lugar a fechar).
 */
export interface PrankState {
  readonly sent: readonly PrankHit[];
  readonly received: readonly PrankHit[];
  readonly active: PrankActive | null;
  readonly fineDue: boolean;
  readonly insured: boolean;
  readonly notices: readonly PrankNotice[];
  readonly lost: PrankLoss;
  readonly spent: number;
  readonly visits: { readonly now: Readonly<Record<string, number>>; readonly prev: Readonly<Record<string, number>> };
}

/** Progresso que os papéis contam (de todos os papéis, para qualquer jogador). */
export interface RoleProgress {
  /** Estudos concluídos na Universidade. */
  readonly studies: number;
  /** Semanas que terminaram tranquilas (Estresse baixo e Felicidade alta depois da virada). */
  readonly calmWeeks: number;
  /** Turnos trabalhados por emprego (id do emprego → turnos). */
  readonly shifts: Readonly<Record<string, number>>;
  /** Cartas de evento resolvidas com uma opção social. */
  readonly social: number;
}

/** Papel do jogador: os papéis oferecidos, o escolhido (`null` até a escolha) e o progresso. */
export interface RoleState {
  readonly id: RoleId | null;
  readonly offer: readonly RoleId[];
  readonly progress: RoleProgress;
}

export interface Place {
  readonly id: string;
  readonly label: string;
  readonly zone: number;
  /** Prédio em que o lugar fica: lugares do mesmo prédio não têm deslocamento entre si (só dado, nunca inferido da posição). */
  readonly building?: string;
}

/**
 * Os cinco números que o placar e o resumo comparam. `money` é o dinheiro total do jogador: mão mais banco, menos
 * dívida (ver `moneyOf`).
 */
export interface Stats {
  readonly money: number;
  readonly health: number;
  readonly education: number;
  readonly happiness: number;
  readonly stress: number;
}

export interface Objective {
  readonly id: ObjectiveId;
  /** Verdadeiro a partir da semana de revelação. Só o dono vê (ver `viewFor`). */
  readonly revealed: boolean;
  /** Resultado do objetivo que fecha o capítulo. */
  readonly done: boolean;
  /** Saldo de abertura e total cumprido nos capítulos anteriores da partida longa. */
  readonly chapter?: { readonly startMoney: number; readonly completed: number };
}

export interface JobState {
  readonly jobId: string;
  readonly xp: number;
  readonly promoted: boolean;
}

/** Como terminou o último aluguel vencido: pago (em casa ou na virada) ou atrasado (parte virou dívida com multa). */
export type RentOutcome = "paid" | "late";

export interface Housing {
  readonly tier: HousingTier;
  /** Semanas até o próximo aluguel (4 → o aluguel cai no fim das semanas 4, 8 e 12; 1 = vence nesta semana). */
  readonly rentDueIn: number;
  /** O aluguel que vence nesta semana já foi pago em casa (a virada não cobra de novo). */
  readonly rentPaid: boolean;
  /** Resultado do último vencimento (`null` antes do primeiro). */
  readonly rentLast: RentOutcome | null;
  /** A carta “aluguel vence esta semana” está aberta: abre no começo da semana do vencimento e fecha quando o jogador a fecha. */
  readonly rentNotice: boolean;
  /** Aluguel em aberto: o que o aluguel atrasado somou à dívida (falta mais multa) e ainda não foi pago. Nunca passa da dívida. */
  readonly rentArrears: number;
  /** Aviso de despejo: semanas de graça que restam (0 = sem aviso). Na virada em que chega a 0 com aluguel em aberto, despeja. */
  readonly evictionNotice: number;
  /** Despejado com o aluguel ainda em aberto: os itens de casa (geladeira, camas) ficam bloqueados até quitar. */
  readonly evicted: boolean;
  /** Sem-teto (despejado do Quarto): não paga aluguel, não descansa em casa e perde Saúde toda semana até quitar. */
  readonly homeless: boolean;
  /** A carta do despejo (aviso ou despejo feito) está aberta até o jogador fechar. */
  readonly evictionCard: boolean;
}

/** Bens do jogador (compras únicas na Loja de móveis). Dados puros: serializam em JSON. */
export interface Equipment {
  readonly fridge: boolean;
  /** Cama simples. */
  readonly bed: boolean;
  /** Cama luxuosa: só vale morando na cobertura. */
  readonly luxuryBed: boolean;
}
export type EquipmentId = keyof Equipment;

/** Veículos do jogador (compra única na Revenda; ficam em `player.transport`). */
export type VehicleId = "car";

/** Nível do sono (moradia + bens). Ver `sleep` em content/catalog.json. */
export type SleepLevel = "mattress" | "simple" | "luxury";

/** Como se vai: a pé (grátis, sempre disponível), de ônibus (tarifa por viagem) ou de carro (compra única). */
export type TravelMode = "foot" | "bus" | "car";
/** Forma de pagar o ônibus: o passe ativo (tarifa $0), o bilhete pendente ou a tarifa na hora (mesmo valor). */
export type TravelPayment = "ticket" | "cash" | "pass";

/**
 * Posse de transporte de UM jogador (serializável). `car` e `ticket` sobrevivem à virada; `pass` são as semanas que
 * restam do passe de ônibus (0 = sem passe), decididas só na virada de semana e na compra.
 */
export interface Transport {
  readonly car: boolean;
  readonly ticket: boolean;
  readonly pass: number;
}

/** Bônus de tempo do sono: restam `charges` viagens ou ações com desconto (até a virada da semana). */
export interface RestBonus {
  readonly level: Exclude<SleepLevel, "mattress">;
  readonly charges: number;
}

/** Uso de transporte numa semana (só para os bots estimarem o valor do passe e do carro; nada o lê nas regras). */
export interface TripLog {
  /** Viagens feitas. */
  readonly trips: number;
  /** Viagens de ônibus (as que um passe pagaria). */
  readonly bus: number;
  /** Horas cobradas nas viagens que não foram de carro. */
  readonly hours: number;
  /** Horas de chuva pagas nas viagens a pé da semana (teto `balance.weather.walkExtraWeekCap`). Ausente = 0. */
  readonly rain?: number;
}

/**
 * Jogador (humano ou bot). Faixas: cash e bank 0..9999, debt 0..200 (`balance.bank.debtCap`);
 * health/education/happiness/stress/clothes 0..100; fridge 0..14. Clamp após cada efeito.
 */
export interface PlayerState extends Omit<Stats, "money"> {
  readonly name: string;
  /** Retrato do jogador (`content/portraits.json`), sorteado pela semente; só apresentação, não muda regra. */
  readonly portraitId: string;
  readonly kind: PlayerKind;
  /** Dinheiro em mão: salário, bicos e prêmios entram aqui; compras e eventos saem daqui (não há cartão). */
  readonly cash: number;
  /** Dinheiro guardado no banco: a salvo de assaltos; só se movimenta no prédio do banco. */
  readonly bank: number;
  /** Dívida com o banco: rende juros na virada da semana e nunca passa do teto. */
  readonly debt: number;
  /**
   * A visita atual ao banco já pagou as horas (a primeira operação). Volta a `false` quando o jogador sai do lugar ou
   * começa uma nova semana.
   */
  readonly bankVisitPaid: boolean;
  /** Perfil de bot (`bot_grana`, …); `null` para o humano. */
  readonly profile: string | null;
  readonly placeId: string;
  /** Horas restantes na semana, inteiras, nunca negativas. */
  readonly hours: number;
  readonly clothes: number;
  /** Refeições estocadas (0..14). */
  readonly fridge: number;
  readonly mealsThisWeek: number;
  readonly leisureThisWeek: number;
  /**
   * Vezes que cada ação de lazer decrescente (`balance.leisureRepeat.actions`) já foi feita nesta semana, por `actionId`.
   * Zera na abertura da semana.
   */
  readonly leisureUses: Readonly<Record<string, number>>;
  readonly job: JobState | null;
  readonly housing: Housing;
  /** Aluguéis pagos em dia na partida (pagos em casa ou cobrados na virada sem multa). */
  readonly rentOnTime: number;
  /** Bens comprados na Loja de móveis. Sem geladeira não há onde guardar comida. */
  readonly equipment: Equipment;
  /** Carro, bilhete e passe de ônibus deste jogador. */
  readonly transport: Transport;
  /** Bônus de tempo do sono (`null` = nenhum). Renovado ao dormir, nunca acumulado, zerado na virada da semana. */
  readonly restBonus: RestBonus | null;
  /** Viagens desta semana e da anterior (só heurística dos bots). */
  readonly tripLog: { readonly now: TripLog; readonly prev: TripLog };
  readonly hospitalCount: number;
  /** Renegociações de dívida feitas na partida. */
  readonly renegotiations: number;
  /** Viradas que restam com os juros congelados pela renegociação (0 = juros normais). */
  readonly interestFreeWeeks: number;
  /** Bicos feitos nesta semana (zera na abertura da semana). */
  readonly gigsThisWeek: number;
  /** Esgotamento: esta semana tem `balance.hours.burnoutNext` h. Fica verdadeiro durante a semana afetada. */
  readonly burnoutNext: boolean;
  /** Internação: esta semana tem `balance.hours.hospitalNext` h. Extensão: o contrato só lista `hospitalCount`. */
  readonly hospitalNext: boolean;
  /** Reservado: o MVP não elimina ninguém (a regra não está fechada). */
  readonly eliminated: boolean;
  readonly objective: Objective;
  /** Evento pessoal da semana ainda sem resposta (id em content/events.json). */
  readonly pendingEvent: string | null;
  /** Histórico pessoal de sorteios, do mais antigo ao mais recente. */
  readonly recentEvents: readonly string[];
  /** Fotografia do começo da semana (base do resumo). */
  readonly weekStart: Stats;
  /** Sequência da mesma ação (`actionId`) na semana, para a regra “sem 4ª repetição”. */
  readonly repeat: { readonly key: string; readonly count: number } | null;
  /** Papel: a oferta e a escolha são secretas até a escolha; depois, o nome do papel e os pontos são públicos. */
  readonly role: RoleState;
  /** Pet: tipo, humor e pontos são públicos no placar. */
  readonly pet: PetState;
  /** Pegadinhas mandadas e recebidas, efeito da semana, seguro e cartas. */
  readonly prank: PrankState;
}

/** Variações reais (já com clamp). `money` é a variação do dinheiro em mão. */
export interface Deltas {
  readonly money: number;
  readonly health: number;
  readonly education: number;
  readonly happiness: number;
  readonly stress: number;
  readonly fridge: number;
  readonly meals: number;
}

export interface MaintenanceReport {
  /** Estresse aliviado pelas horas que sobraram (`balance.leftoverHourStress` por hora; 0 ou negativo). */
  readonly restStress: number;
  /** Refeições que faltaram para o mínimo da semana. */
  readonly mealsMissing: number;
  readonly hungerHealth: number;
  readonly hungerStress: number;
  readonly leisureHappiness: number;
  readonly stressHealth: number;
  readonly stressHappiness: number;
  readonly burnout: boolean;
  readonly clothesWear: number;
  /** Desgaste geral da semana (variações, negativas). */
  readonly wearHealth: number;
  readonly cityStress: number;
  readonly wearHappiness: number;
  /** Aluguel cobrado na virada (banco e mão); 0 se não venceu ou se já tinha sido pago em casa. */
  readonly rentPaid: number;
  /** O aluguel venceu nesta virada e banco e mão não cobriram tudo: a falta virou dívida com multa. */
  readonly rentLate: boolean;
  /** Multa do atraso (0 sem atraso). */
  readonly rentFine: number;
  /** Quanto a dívida cresceu pelo aluguel atrasado (falta mais multa, sem passar do teto). */
  readonly rentToDebt: number;
  /** O aluguel atrasou nesta virada e abriu um aviso de despejo. */
  readonly evictionNotice: boolean;
  /** Despejo feito nesta virada (o aluguel continuou em aberto até o fim da graça). */
  readonly evicted: boolean;
  /** Ficou sem-teto nesta virada (o despejo foi do Quarto). */
  readonly homelessNow: boolean;
  /** Saúde perdida por estar sem-teto na semana que acabou (0 ou negativo). */
  readonly homelessHealth: number;
  /** Os juros estavam congelados nesta virada (renegociação). */
  readonly interestFrozen: boolean;
  /** Juros da dívida cobrados nesta virada (somam à dívida). */
  readonly interest: number;
  /** Semanas de passe de ônibus que restam depois desta virada (0 = sem passe). */
  readonly passWeeksLeft: number;
  /** O passe venceu nesta virada. */
  readonly passExpired: boolean;
  /** O bônus de sono que ainda restava foi zerado na virada. */
  readonly sleepExpired: boolean;
  readonly hospital: boolean;
  readonly hospitalCost: number;
  /** Horas da semana seguinte (60, 48 ou 30). */
  readonly nextHours: number;
}

export interface PlayerWeekSummary {
  readonly player: number;
  readonly name: string;
  readonly start: Stats;
  readonly end: Stats;
  readonly meals: number;
  readonly leisure: number;
  readonly maintenance: MaintenanceReport;
  /** Pet na virada (só quando o jogador tinha pet). */
  readonly pet?: PetWeekReport;
}

/** Resumo público da semana (só números que o placar já mostra; nunca o objetivo). */
export interface WeekSummary {
  readonly week: number;
  readonly weather: WeatherId;
  /** Manchete do jornal que valeu na semana que fechou (`null` = semana sem manchete): o efeito termina aqui. */
  readonly news: string | null;
  readonly players: readonly PlayerWeekSummary[];
}

/** Categorias da pontuação, na ordem do placar (ver content/scoring.json). */
export type ScoreCategoryId = "money" | "health" | "education" | "happiness" | "career" | "home" | "punctuality" | "missions" | "role" | "pet" | "stress";

/**
 * Pontos de cada categoria. `stress` é a penalidade: zero ou negativa. O total é a soma de todas. Categorias que ainda
 * não existem no jogo valem 0.
 */
export type ScoreBreakdown = Readonly<Record<ScoreCategoryId, number>>;

export interface PlayerResult {
  readonly player: number;
  readonly name: string;
  readonly kind: PlayerKind;
  readonly score: number;
  readonly breakdown: ScoreBreakdown;
  readonly objectiveDone: boolean;
  readonly objectivesDone?: number;
  readonly rank: number;
}

export interface GameResult {
  /** Do primeiro ao último, já com o desempate aplicado. */
  readonly ranking: readonly PlayerResult[];
  readonly winner: number;
}

export interface GameState {
  readonly contentVersion: {
    readonly balance: number;
    readonly map: number;
    readonly catalog: number;
    readonly events: number;
    readonly jobs: number;
  };
  /** Ausente na partida padrão. */
  readonly weeks?: number;
  readonly rngState: number;
  readonly week: number;
  readonly phase: Phase;
  /** Índice do jogador ativo (turno). */
  readonly turn: number;
  /**
   * Ordem do turno da semana: os índices dos jogadores, do primeiro ao último a jogar. Calculada na abertura da semana
   * (rotação; na última semana, o placar). A semana fecha depois do último da lista.
   */
  readonly order: readonly number[];
  readonly weather: WeatherId;
  /** Manchete do jornal desta semana (id em content/newspaper.json), a mesma para todos; `null` = sem manchete. */
  readonly news: string | null;
  readonly players: readonly PlayerState[];
  /** Resumo da última semana encerrada (null na semana 1). */
  readonly lastSummary: WeekSummary | null;
  /** Só existe após a última semana. */
  readonly result: GameResult | null;
}

export type TurnRejection = "game_over" | "not_your_turn" | "event_pending";
export type WalkRejection =
  | TurnRejection
  | "unknown_destination"
  | "unknown_mode"
  | "unknown_payment"
  | "same_place"
  | "no_car"
  | "no_service"
  | "no_pass"
  | "no_ticket"
  | "insufficient_money"
  | "debt_limit"
  | "insufficient_hours"
  /** O destino está fechado para o jogador nesta semana (pegadinha Fechar lugar). */
  | "place_closed";
export type ActionRejection =
  | TurnRejection
  | "unknown_action"
  | "wrong_place"
  /** O lugar está fechado nesta semana pela manchete do jornal. */
  | "place_closed"
  | "already_owned"
  | "pass_active"
  | "not_resident"
  | "no_fridge"
  | "no_stock"
  | "fridge_full"
  | "insufficient_money"
  | "debt_limit"
  | "insufficient_hours"
  | "no_job"
  | "already_employed"
  | "education_required"
  /** Cuidar do pet sem ter pet. */
  | "no_pet"
  /** O pet já foi cuidado nesta semana. */
  | "pet_cared"
  /** A compra de pets acabou (depois da semana-limite). */
  | "pet_closed"
  /** O lugar está fechado para o jogador nesta semana (pegadinha Fechar lugar). */
  | "place_closed"
  /** O aluguel não vence nesta semana. */
  | "rent_not_due"
  /** O aluguel desta semana já foi pago. */
  | "rent_paid"
  /** A ação já foi feita o máximo de vezes nesta semana. */
  | "weekly_limit"
  /** A dívida já foi renegociada o máximo de vezes na partida. */
  | "already_renegotiated"
  /** Não há dívida para renegociar. */
  | "no_debt";
/**
 * Por que a Banca recusa uma compra. Ordem de verificação: turno → lugar → pegadinha → alvo → semana (`shop_closed`,
 * `close_late`) → limites (`already_sent`, `target_hit`, `same_target`, `leader_immune`) → restrições do efeito
 * (`target_broke`, `need_place`, `place_protected`) → seguro já ativo (`insured`) → dívida → dinheiro → horas.
 */
export type PrankRejection =
  | TurnRejection
  | "wrong_place"
  | "unknown_prank"
  /** Alvo inexistente ou o próprio jogador. */
  | "bad_target"
  /** Nada é vendido nas últimas semanas da partida. */
  | "shop_closed"
  /** Fechar lugar não é vendido nas últimas semanas. */
  | "close_late"
  /** O atacante já mandou a pegadinha desta semana. */
  | "already_sent"
  /** O alvo já recebeu uma pegadinha nesta semana. */
  | "target_hit"
  /** O mesmo alvo da semana passada. */
  | "same_target"
  /** Líder isolado que já foi alvo nas semanas seguidas permitidas. */
  | "leader_immune"
  /** Mão leve: o alvo tem pouco dinheiro em mão. */
  | "target_broke"
  /** Fechar lugar sem lugar escolhido (ou lugar inexistente). */
  | "need_place"
  /** Lugar que nunca fecha (comida, descanso, banco, agência) ou o trabalho do alvo. */
  | "place_protected"
  /** Já tem um seguro ativo. */
  | "insured"
  | "debt_limit"
  | "insufficient_money"
  | "insufficient_hours";
/** Por que a decisão da Multa-surpresa foi recusada. */
export type FineRejection = "game_over" | "not_your_turn" | "event_pending" | "no_fine";
/** Operações do banco: depositar e sacar movem dinheiro entre a mão e o banco; pegar e pagar empréstimo mexem na dívida. */
export type BankOp = "deposit" | "withdraw" | "borrow" | "repay";
export type BankRejection =
  | TurnRejection
  | "unknown_op"
  | "wrong_place"
  | "invalid_amount"
  /** Falta dinheiro em mão (depositar ou pagar dívida). */
  | "insufficient_money"
  /** Falta dinheiro no banco (sacar). */
  | "insufficient_bank"
  /** O empréstimo passaria do teto da dívida. */
  | "debt_cap"
  /** Pagar mais do que se deve. */
  | "exceeds_debt"
  | "insufficient_hours";
/** Por que a escolha de papel foi recusada. */
export type RoleRejection = TurnRejection | "already_chosen" | "unknown_role";
export type EventRejection = "game_over" | "not_your_turn" | "no_event" | "unknown_option" | "insufficient_money" | "insufficient_hours";

/** Toda ação pode trazer `by`: se não for o jogador ativo, a regra recusa (turno ativo). */
export type Action =
  /**
   * Viagem. Sem `mode` é a pé (grátis, como sempre foi). `pay` só vale no ônibus; sem ele usa o passe ativo, depois o
   * bilhete pendente, ou paga na hora (mesma tarifa).
   */
  | { readonly type: "Walk"; readonly to: string; readonly mode?: TravelMode; readonly pay?: TravelPayment; readonly by?: number }
  | { readonly type: "DoAction"; readonly placeId: string; readonly actionId: string; readonly params?: { readonly jobId: string }; readonly by?: number }
  | { readonly type: "ChooseEvent"; readonly eventId: string; readonly optionIndex: number; readonly by?: number }
  /** Operação no banco (só no prédio do banco): `amount` é um inteiro positivo, em $. */
  | { readonly type: "Bank"; readonly op: BankOp; readonly amount: number; readonly by?: number }
  /** Fecha a carta do aluguel do jogador ativo (só aviso: não muda dinheiro nem horas). */
  | { readonly type: "CloseRentNotice"; readonly by?: number }
  /** Encerra o turno do jogador ativo; o último a encerrar fecha a semana. */
  | { readonly type: "EndWeek"; readonly by?: number }
  /** Escolhe o papel entre os oferecidos (uma vez por partida, na vez do jogador). */
  | { readonly type: "ChooseRole"; readonly roleId: string; readonly by?: number }
  /** Compra uma pegadinha na Banca do Zoeiro contra o jogador `target`; `placeId` só em Fechar lugar. */
  | { readonly type: "Prank"; readonly effect: string; readonly target: number; readonly placeId?: string; readonly by?: number }
  /** Compra o seguro de pegadinha na Banca do Zoeiro. */
  | { readonly type: "BuyInsurance"; readonly by?: number }
  /** Decide a Multa-surpresa da semana: pagar (`pay`) ou contestar perdendo horas. */
  | { readonly type: "ResolveFine"; readonly pay: boolean; readonly by?: number }
  /** Dispensa as cartas de pegadinha do começo do turno. */
  | { readonly type: "DismissPranks"; readonly by?: number };

export type GameEvent =
  | {
      readonly type: "Walked";
      readonly player: number;
      readonly from: string;
      readonly to: string;
      /** Horas realmente cobradas (depois do modo e do sono; a pé na chuva inclui a hora a mais). */
      readonly hours: number;
      /** Horas poupadas pelo sono nesta viagem (só quando o desconto foi aplicado). */
      readonly saved?: number;
      /** Animação mais rápida (cama luxuosa na cobertura), só quando o desconto foi aplicado. */
      readonly fast?: boolean;
      /** Os dois lugares são do mesmo prédio: sem deslocamento (0 h), só subir ou descer. */
      readonly sameBuilding?: true;
      /** Modo, só quando não é a pé. */
      readonly mode?: TravelMode;
      /** Horas poupadas pelo modo (ônibus/carro), só quando não é a pé. */
      readonly modeSaved?: number;
      /** Dinheiro cobrado na hora (ônibus pago na hora). */
      readonly fare?: number;
      /** O bilhete pendente foi usado (nada foi cobrado na hora). */
      readonly ticket?: true;
      /** O passe ativo pagou a viagem (tarifa $0; bilhete e dinheiro intactos). */
      readonly pass?: true;
      /** Horas poupadas pelo perk do pet (1ª viagem a pé da semana). */
      readonly petSaved?: number;
      /** Horas a mais pela pegadinha da semana (Chiclete no tênis ou Lentidão). */
      readonly prankHours?: number;
    }
  | {
      readonly type: "WalkRejected";
      readonly player: number;
      readonly to: string;
      readonly reason: WalkRejection;
      /** Modo e pagamento pedidos, só quando não eram o padrão (a pé, sem `pay`): a interface explica pelo pedido. */
      readonly mode?: TravelMode;
      readonly pay?: TravelPayment;
    }
  | {
      readonly type: "ActionDone";
      readonly player: number;
      readonly placeId: string;
      readonly actionId: string;
      /** Horas realmente cobradas (já com o desconto do sono). */
      readonly hours: number;
      readonly deltas: Deltas;
      readonly jobId?: string;
      readonly promoted?: boolean;
      /** Horas poupadas pelo sono nesta ação. */
      readonly saved?: number;
      readonly unlocked?: EquipmentId;
      readonly moved?: HousingTier;
      /** Veículo comprado. */
      readonly vehicle?: VehicleId;
      /** Bilhete de ônibus comprado (fica pendente para a próxima viagem). */
      readonly ticket?: true;
      /** Passe de ônibus comprado ou renovado: semanas de validade a partir de agora (nunca soma). */
      readonly pass?: number;
      /** Descanso: nível do sono e carga de bônus resultante. */
      readonly sleep?: { readonly level: SleepLevel; readonly charges: number };
      /** Pet comprado. */
      readonly pet?: PetId;
      /** Pet cuidado nesta ação. */
      readonly petCared?: true;
    }
  | { readonly type: "ActionRejected"; readonly player: number; readonly placeId: string; readonly actionId: string; readonly reason: ActionRejection; readonly jobId?: string }
  | {
      readonly type: "BankDone";
      readonly player: number;
      readonly op: BankOp;
      readonly amount: number;
      /** Horas cobradas. */
      readonly hours: number;
      /** Mão, banco e dívida depois da operação. */
      readonly cash: number;
      readonly bank: number;
      readonly debt: number;
    }
  | { readonly type: "BankRejected"; readonly player: number; readonly op: BankOp; readonly amount: number; readonly reason: BankRejection }
  | {
      readonly type: "EventChosen";
      readonly player: number;
      readonly eventId: string;
      readonly optionIndex: number;
      readonly hours: number;
      readonly deltas: Deltas;
      /** Opção com sorteio: `true` se deu certo. Ausente nas opções sem sorteio. */
      readonly lucky?: boolean;
    }
  | { readonly type: "EventRejected"; readonly player: number; readonly eventId: string; readonly optionIndex: number; readonly reason: EventRejection }
  | { readonly type: "EndWeekRejected"; readonly player: number; readonly reason: TurnRejection }
  | { readonly type: "RoleChosen"; readonly player: number; readonly roleId: RoleId }
  | { readonly type: "RoleRejected"; readonly player: number; readonly roleId: string; readonly reason: RoleRejection }
  | {
      readonly type: "PrankSent";
      readonly player: number;
      readonly target: number;
      readonly effect: PrankId;
      readonly price: number;
      readonly hours: number;
      /** Barrada pelo seguro do alvo. */
      readonly blocked: boolean;
      readonly placeId?: string;
    }
  | { readonly type: "PrankRejected"; readonly player: number; readonly target: number; readonly effect: string; readonly reason: PrankRejection; readonly placeId?: string }
  | { readonly type: "InsuranceBought"; readonly player: number; readonly price: number; readonly hours: number }
  | { readonly type: "InsuranceRejected"; readonly player: number; readonly reason: PrankRejection }
  /** Multa decidida: `paid` é o valor cobrado (0 ao contestar) e `hours` as horas perdidas (0 ao pagar). */
  | { readonly type: "FineResolved"; readonly player: number; readonly paid: number; readonly hours: number }
  | { readonly type: "FineRejected"; readonly player: number; readonly reason: FineRejection }
  | { readonly type: "PranksDismissed"; readonly player: number }
  | { readonly type: "RentNoticeClosed"; readonly player: number }
  | { readonly type: "RentNoticeRejected"; readonly player: number; readonly reason: TurnRejection | "no_notice" }
  /** `auto`: a semana encerrou sozinha (0 h, ou nenhuma ação cabe nas horas que restam). */
  | { readonly type: "TurnEnded"; readonly player: number; readonly auto?: true }
  | { readonly type: "TurnStarted"; readonly player: number }
  | { readonly type: "WeekEnded"; readonly summary: WeekSummary }
  | { readonly type: "WeekStarted"; readonly week: number; readonly weather: WeatherId; readonly news: string | null }
  | { readonly type: "GameEnded"; readonly result: GameResult };

export interface StepResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}

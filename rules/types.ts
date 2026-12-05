export type Attribute = "health" | "education" | "happiness" | "stress";
export type HousingTier = "couch" | "cheap" | "nice";
export type ObjectiveId = "sage" | "bonvivant" | "saver";
export type WeatherId = "normal" | "rain";
export type PlayerKind = "human" | "bot";
export type Phase = "playing" | "ended";

export interface Place {
  readonly id: string;
  readonly label: string;
  readonly zone: number;
}

/** Os cinco números que o placar e o resumo comparam. */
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
  /** Preenchido só na checagem da semana 12. */
  readonly done: boolean;
}

export interface JobState {
  readonly jobId: string;
  readonly xp: number;
  readonly promoted: boolean;
}

export interface Housing {
  readonly tier: HousingTier;
  /** Semanas até o próximo aluguel (4 → o aluguel cai no fim das semanas 4, 8 e 12). */
  readonly rentDueIn: number;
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
}

/**
 * Jogador (humano ou bot). Faixas da spec: money −200..9999; health/education/happiness/stress/clothes 0..100;
 * fridge 0..14. Clamp após cada efeito.
 */
export interface PlayerState extends Stats {
  readonly name: string;
  readonly kind: PlayerKind;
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
  readonly job: JobState | null;
  readonly housing: Housing;
  /** Bens comprados na Loja de móveis. Sem geladeira não há onde guardar comida. */
  readonly equipment: Equipment;
  /** Carro, bilhete e passe de ônibus deste jogador. */
  readonly transport: Transport;
  /** Bônus de tempo do sono (`null` = nenhum). Renovado ao dormir, nunca acumulado, zerado na virada da semana. */
  readonly restBonus: RestBonus | null;
  /** Viagens desta semana e da anterior (só heurística dos bots). */
  readonly tripLog: { readonly now: TripLog; readonly prev: TripLog };
  readonly hospitalCount: number;
  /** Esgotamento: esta semana tem 48 h. Fica verdadeiro durante a semana afetada. */
  readonly burnoutNext: boolean;
  /** Internação: esta semana tem 30 h. Extensão: o contrato só lista `hospitalCount`. */
  readonly hospitalNext: boolean;
  /** Reservado: o MVP não elimina ninguém (a regra não está fechada). */
  readonly eliminated: boolean;
  /** Dinheiro negativo ao fim do fim de semana. */
  readonly debt: boolean;
  readonly objective: Objective;
  /** Evento pessoal da semana ainda sem resposta (id em content/events.json). */
  readonly pendingEvent: string | null;
  /** Histórico pessoal de sorteios, do mais antigo ao mais recente. */
  readonly recentEvents: readonly string[];
  /** Fotografia do começo da semana (base do resumo). */
  readonly weekStart: Stats;
  /** Sequência da mesma ação (`actionId`) na semana, para a regra “sem 4ª repetição”. */
  readonly repeat: { readonly key: string; readonly count: number } | null;
}

/** Variações reais (já com clamp). */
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
  readonly rentPaid: number;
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
}

/** Resumo público da semana (só números que o placar já mostra; nunca o objetivo). */
export interface WeekSummary {
  readonly week: number;
  readonly weather: WeatherId;
  readonly players: readonly PlayerWeekSummary[];
}

export interface ScoreBreakdown {
  readonly money: number;
  readonly health: number;
  readonly education: number;
  readonly happiness: number;
  /** Bônus do objetivo (0 se não cumprido). */
  readonly objective: number;
  /** Pontos subtraídos do total por estresse (zero ou positivo). */
  readonly stressPenalty: number;
}

export interface PlayerResult {
  readonly player: number;
  readonly name: string;
  readonly kind: PlayerKind;
  readonly score: number;
  readonly breakdown: ScoreBreakdown;
  readonly objectiveDone: boolean;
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
  readonly rngState: number;
  readonly week: number;
  readonly phase: Phase;
  /** Índice do jogador ativo (turno). O humano é o 0 e joga primeiro. */
  readonly turn: number;
  readonly weather: WeatherId;
  readonly players: readonly PlayerState[];
  /** Resumo da última semana encerrada (null na semana 1). */
  readonly lastSummary: WeekSummary | null;
  /** Só existe depois da semana 12. */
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
  | "insufficient_hours";
export type ActionRejection =
  | TurnRejection
  | "unknown_action"
  | "wrong_place"
  | "already_owned"
  | "pass_active"
  | "not_resident"
  | "no_fridge"
  | "no_stock"
  | "fridge_full"
  | "insufficient_money"
  | "insufficient_hours"
  | "no_job"
  | "already_employed"
  | "education_required";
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
  /** Encerra o turno do jogador ativo; o último a encerrar fecha a semana. */
  | { readonly type: "EndWeek"; readonly by?: number };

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
    }
  | { readonly type: "ActionRejected"; readonly player: number; readonly placeId: string; readonly actionId: string; readonly reason: ActionRejection; readonly jobId?: string }
  | { readonly type: "EventChosen"; readonly player: number; readonly eventId: string; readonly optionIndex: number; readonly hours: number; readonly deltas: Deltas }
  | { readonly type: "EventRejected"; readonly player: number; readonly eventId: string; readonly optionIndex: number; readonly reason: EventRejection }
  | { readonly type: "EndWeekRejected"; readonly player: number; readonly reason: TurnRejection }
  | { readonly type: "TurnEnded"; readonly player: number }
  | { readonly type: "TurnStarted"; readonly player: number }
  | { readonly type: "WeekEnded"; readonly summary: WeekSummary }
  | { readonly type: "WeekStarted"; readonly week: number; readonly weather: WeatherId }
  | { readonly type: "GameEnded"; readonly result: GameResult };

export interface StepResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}

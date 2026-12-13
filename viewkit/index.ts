import { places } from "../rules";
import type { Action, CatchUp, GameEvent, GameView, Place, TurnRecord, WeekEndPreview } from "../rules";
import type { Outfit } from "./scene";
import { tripOptions } from "./travel";
import type { TripOptions } from "./travel";
import type { WalkAnim } from "./walk";
import type { HudScore } from "./scoreHud";

interface Destination {
  readonly place: Place;
  /** Horas da viagem a pé (o padrão, sempre disponível se as horas dão). */
  readonly hours: number;
  readonly isCurrent: boolean;
  /** Os três modos para ir até aqui, já cotados pelas regras (ausente no lugar atual). */
  readonly trip?: TripOptions;
}

export interface ViewProps {
  /** Projeção do jogo para o humano (`viewFor`): as vistas nunca recebem o estado completo. */
  readonly state: GameView;
  readonly events: readonly GameEvent[];
  readonly destinations: readonly Destination[];
  readonly dispatch: (action: Action) => void;
}

/**
 * Aviso antes de encerrar a semana: refeição ou lazer em falta (a prévia vem das regras) e, uma vez por semana, as
 * horas que sobram. A decisão é do jogador.
 */
export interface EndWeekPrompt {
  readonly preview: WeekEndPreview;
  /** Horas que sobram, quando a pergunta das horas vale nesta abertura do aviso (ausente = não pergunta). */
  readonly hoursLeft?: number;
  /** “Não perguntar de novo” marcado (só existe junto com `hoursLeft`). */
  readonly skipLeftover?: boolean;
  readonly onSkipLeftover?: (skip: boolean) => void;
  /** “Voltar e planejar”: fecha o aviso e devolve o jogo ao jogador, sem encerrar nada. */
  readonly onStay: () => void;
  /** “Encerrar mesmo assim”: encerra a semana de verdade. */
  readonly onConfirm: () => void;
}

export interface BotReplayPreference {
  readonly skip: boolean;
  readonly onChange: (skip: boolean) => void;
}

/** Fluxo da partida controlado pelo App (resumo da semana, placar, novo jogo); só estado de interface. */
export interface FlowProps {
  readonly botReplay?: BotReplayPreference;
  readonly promotion?: { readonly event: Extract<GameEvent, { type: "ActionDone" }>; readonly onClose: () => void };
  /** Há resumo de semana encerrada ainda não visto. */
  readonly summaryDue: boolean;
  readonly onAckSummary: () => void;
  readonly onNewGame: () => void;
  readonly scoreboardOpen: boolean;
  readonly onToggleScoreboard: () => void;
  readonly onCloseScoreboard: () => void;
  /** Aviso aberto antes de encerrar a semana (ausente quando não há pendência ou o aviso está fechado). */
  readonly endWeek?: EndWeekPrompt;
  /** Hot-seat com 2+ humanos: nome de quem está jogando (só do próprio jogador). Ausente na partida solo. */
  readonly playerLabel?: string;
  /** Online (cada um no seu aparelho): o HUD diz "Sua vez" no lugar de "Vez de <nome>". */
  readonly ownTurn?: boolean;
  /** Abre o menu de jogos salvos (só a partida solo com salvamento); ausente = sem o botão. */
  readonly onOpenSaves?: () => void;
  /** Aviso da última semana e tela "Última chance" ainda não vistos por quem está com o aparelho. */
  readonly lastChanceDue?: boolean;
  readonly onAckLastChance?: () => void;
  /** Últimas vezes dos outros jogadores (feed do placar), já na versão pública. */
  readonly turns?: readonly TurnRecord[];
  /** “Ver turno de X”: rever a última vez de outro jogador. Não gasta horas. */
  readonly onWatch?: (player: number) => void;
  /** Resumo do que aconteceu desde a última vez de quem está com o aparelho (hot-seat). */
  readonly catchUp?: { readonly data: CatchUp; readonly onClose: () => void };
  /** Pontos, posição e efeitos de quem está jogando (`hudScoreFromView`), para o HUD. */
  readonly score?: HudScore;
  /** Online: quem caiu ou está no automático, para o selo no placar. */
  readonly presence?: PresenceOf;
}

/** Presença de um lugar no online: "caiu" (fora há pouco), "auto" (o bot joga por ele) ou "left" (saiu). */
export type Presence = "away" | "auto" | "left";
export type PresenceOf = (player: number) => Presence | null;

/** Props das vistas A e C: leem o mesmo estado; só o HUD e o App mudam o jogo. */
export interface StageProps extends ViewProps {
  readonly walk: WalkAnim | null;
  readonly outfit: Outfit;
  /** Identidade pública do peão exibido durante a vez de um bot. */
  readonly replayPawn?: { readonly index: number; readonly name: string; readonly portraitId: string; readonly jobLevel: number };

  /** Cidade: destino selecionado (aguardando confirmação) e a troca dele. Selecionar nunca cobra nada. */
  readonly selectedId?: string | null;
  readonly onSelect?: (placeId: string | null) => void;
  /** Online: quem caiu ou está no automático (o estado do peão no mapa). Ausente fora do online. */
  readonly presence?: PresenceOf;
}

export function destinationsFor(state: GameView): readonly Destination[] {
  const currentPlace = places.find((place) => place.id === state.placeId);
  if (!currentPlace) {
    throw new Error(`Lugar atual desconhecido: ${state.placeId}`);
  }

  return places.map((place) => {
    if (place.id === currentPlace.id) return { place, isCurrent: true, hours: 0 };
    const trip = tripOptions(state, currentPlace, place);
    return { place, isCurrent: false, hours: trip.options[0].quote.hours, trip };
  });
}

export function selectView<View>(search: string, views: ReadonlyMap<string, View>, fallback: View): View {
  const name = new URLSearchParams(search).get("view");
  return name === null ? fallback : views.get(name) ?? fallback;
}

import { places } from "../rules";
import type { Action, GameEvent, GameView, Place } from "../rules";
import type { Outfit } from "./scene";
import { tripOptions } from "./travel";
import type { TripOptions } from "./travel";
import type { WalkAnim } from "./walk";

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

/** Fluxo da partida controlado pelo App (resumo da semana, placar, novo jogo); só estado de interface. */
export interface FlowProps {
  /** Há resumo de semana encerrada ainda não visto. */
  readonly summaryDue: boolean;
  readonly onAckSummary: () => void;
  readonly onNewGame: () => void;
  readonly scoreboardOpen: boolean;
  readonly onToggleScoreboard: () => void;
  readonly onCloseScoreboard: () => void;
  /** Hot-seat com 2+ humanos: nome de quem está jogando (só do próprio jogador). Ausente na partida solo. */
  readonly playerLabel?: string;
}

/** Props das vistas A e C: leem o mesmo estado; só o HUD e o App mudam o jogo. */
export interface StageProps extends ViewProps {
  readonly walk: WalkAnim | null;
  readonly outfit: Outfit;
  /** Cidade: destino selecionado (aguardando confirmação) e a troca dele. Selecionar nunca cobra nada. */
  readonly selectedId?: string | null;
  readonly onSelect?: (placeId: string | null) => void;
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

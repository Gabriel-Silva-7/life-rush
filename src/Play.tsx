import { useEffect, useRef, useState } from "react";
import balance from "../content/balance.json";
import { previewWeekEnd } from "../rules";
import type { Action, CatchUp, GameEvent, GameView, TurnRecord } from "../rules";
import { SEMANA_CHEIA } from "../viewkit/time";
import { destinationsFor, selectView } from "../viewkit";
import type { BotReplayPreference, PresenceOf } from "../viewkit";
import type { SaveWrite } from "../viewkit/save";
import { useSound } from "../viewkit/sound";
import { REDUCED_MOTION_MS, walkDurationFor } from "../viewkit/routes";
import { townLabelOf } from "../viewkit/town";
import type { HudScore } from "../viewkit/scoreHud";
import type { Outfit } from "../viewkit/scene";
import { prefersReducedMotion, walkKindOf } from "../viewkit/walk";
import type { WalkAnim } from "../viewkit/walk";
import { NullView } from "../views/null/NullView";
import { SlotsDialog } from "../views/save/Saves";
import type { SlotsPanelProps } from "../views/save/Saves";
import { Prototype } from "./Prototype";
import type { StageComponent } from "./Prototype";
import { stages } from "./screens";

export { stages };

// A partida de um jogador na tela: a vista escolhida, o HUD e os diálogos do fluxo, tudo sobre a projeção `view`. Serve
// à partida local (solo e hot-seat, com a sessão no App) e à online (com a `view` que o servidor manda).

/** Fator da duração da caminhada quando o bônus da cama luxuosa se aplica (só animação, não muda horas). */
export const FAST_WALK_FACTOR = 0.6;

/** O que a `Play` de um jogador precisa da pergunta das horas sobrando. */
export interface LeftoverProps {
  /** A pergunta ainda vale nesta semana para este jogador. */
  readonly ask: boolean;
  /** “Não perguntar de novo” marcado. */
  readonly skip: boolean;
  /** A pergunta foi feita (não volta nesta semana). */
  readonly onAsked: () => void;
  readonly onSkip: (skip: boolean) => void;
}

/** Aviso sobre o salvamento durante a partida: gravação que falhou, outra aba mais recente, ou conteúdo atualizado ao continuar. */
export type SaveNotice = Exclude<SaveWrite, "saved"> | "updated";

const saveWarnings: Readonly<Record<SaveNotice, string>> = {
  failed: "Não foi possível salvar neste aparelho: a partida continua só nesta aba.",
  conflict: "Outra aba salvou uma partida mais recente neste aparelho. Esta aba não vai sobrescrevê-la, então o progresso daqui não está sendo salvo.",
  updated: "O jogo foi atualizado desde que você salvou. Sua partida continua com as regras de agora.",
};

/** O que o menu de jogos salvos precisa do App durante a partida (só a partida solo tem). */
export interface SavesUi extends Omit<SlotsPanelProps, "canSave" | "loadReplaces"> {
  /** O menu foi aberto: relê os espaços. */
  readonly onOpen: () => void;
}

export interface PlayProps {
  readonly view: GameView;
  readonly humans: number;
  readonly events: readonly GameEvent[];
  readonly animate: boolean;
  readonly location: string;
  readonly outfit: Outfit;
  readonly seenWeek: number;
  readonly saveWarning: SaveNotice | null;
  /** O menu de jogos salvos (só a partida solo; ausente no hot-seat e sem salvamento). */
  readonly saves?: SavesUi;
  readonly onAct: (action: Action) => readonly GameEvent[];
  readonly onAckSummary: () => void;
  readonly onNewGame: () => void;
  readonly onLocation: (location: string) => void;
  readonly onOutfit: (outfit: Outfit) => void;
  /** Últimas vezes dos outros (versão pública), para o placar. */
  readonly turns: readonly TurnRecord[];
  readonly onWatch: (player: number) => void;
  readonly botReplay?: BotReplayPreference;
  /** Resumo do que mudou desde a última vez deste jogador (hot-seat). */
  readonly catchUp?: { readonly data: CatchUp; readonly onClose: () => void };
  /** Pergunta das horas sobrando ao encerrar a semana (preferência deste jogador). */
  readonly leftover: LeftoverProps;
  /** Pontos, posição e efeitos deste jogador para o HUD. */
  readonly score?: HudScore;
  /**
   * Partida em que a jogada é resolvida longe daqui (online): `onAct` devolve nada na hora e os eventos da própria
   * jogada chegam depois por aqui (`n` sobe a cada lote), com a mesma caminhada e o mesmo menu que a jogada local.
   */
  readonly arrived?: { readonly n: number; readonly events: readonly GameEvent[] };
  /** O HUD diz "Sua vez" (online: cada um no seu aparelho). */
  readonly ownTurn?: boolean;
  /** Online: o selo de quem caiu ou está no automático, no placar. */
  readonly presence?: PresenceOf;
}

/** A partida de quem está com o aparelho: a vista escolhida, o HUD e os diálogos do fluxo, tudo sobre `view`. */
export function Play({ view, humans, events, animate, location, outfit, seenWeek, saveWarning, saves, onAct, onAckSummary, onNewGame, onLocation, onOutfit, turns, onWatch, botReplay, catchUp, leftover, score, arrived, ownTurn = false, presence }: PlayProps) {
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const [walk, setWalk] = useState<WalkAnim | null>(null);
  const walkRef = useRef<WalkAnim | null>(null);
  const walkId = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [notice, setNotice] = useState("");
  const [promotion, setPromotion] = useState<Extract<GameEvent, { type: "ActionDone" }> | null>(null);
  // Menu do lugar (só estado de interface): abre sozinho ao chegar e pode ser fechado/reaberto no local atual.
  const [menuOpen, setMenuOpen] = useState(false);
  // Destino selecionado no mapa ou na lista, aguardando a confirmação. Só estado de tela: selecionar e trocar o modo
  // nunca cobram; só o `Walk` confirmado muda o jogo.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Menu de jogos salvos aberto (só estado de interface).
  const [savesOpen, setSavesOpen] = useState(false);
  // Aviso antes de encerrar a semana (refeição ou lazer em falta, e as horas sobrando uma vez por semana). É só deste
  // jogador (a `Play` é dele) e só estado de tela: as regras não o conhecem, e os bots jogam por dentro de `onAct`, sem
  // passar por aqui. `hours`: esta abertura do aviso pergunta das horas sobrando.
  const [confirmingEnd, setConfirmingEnd] = useState<{ readonly hours: boolean } | null>(null);

  const params = new URLSearchParams(location);
  const viewName = params.get("view") ?? "cidade";
  // Opções de desenvolvimento (troca de vista e de roupa): só com `?debug` na URL.
  const debug = params.has("debug");
  const Stage = selectView<StageComponent | null>(`?view=${encodeURIComponent(viewName)}`, stages, null);
  // Na cidade o apartamento simples chama-se “Apartamento” (a regra o chama de “Casa”).
  const labelOf = viewName === "cidade" ? townLabelOf : undefined;
  // Com 2+ humanos o resumo é uma tela própria da sessão (público, antes da passagem): nunca reaparece aqui.
  const summaryDue = humans < 2 && view.phase === "playing" && view.lastSummary !== null && view.lastSummary.week > seenWeek;
  // Aviso da última semana e "Última chance": uma vez por montagem (cada humano tem a sua), depois do resumo.
  const sound = useSound();
  const indoors = viewName === "cidade" && menuOpen && view.canAct;
  useEffect(() => sound.setIndoors(indoors), [sound, indoors]);
  useEffect(() => () => sound.setIndoors(false), [sound]);
  const [lastChanceSeen, setLastChanceSeen] = useState(false);
  const lastChanceDue = view.lastChance !== null && !lastChanceSeen && !summaryDue;
  const finalWeekCue = useRef(false);
  useEffect(() => {
    if (!lastChanceDue || finalWeekCue.current) return;
    finalWeekCue.current = true;
    sound.play("finalWeek");
  }, [lastChanceDue, sound]);
  const isTown = viewName === "cidade";
  const townRef = useRef(isTown);
  const fullRef = useRef(false);
  townRef.current = isTown;
  useEffect(() => () => clearTimeout(timer.current), []);

  function endWalk() {
    if (!walkRef.current) return;
    clearTimeout(timer.current);
    walkRef.current = null;
    setWalk(null);
    // A caminhada que encerrou a semana (semana cheia) deixa o aviso e não abre o menu.
    if (fullRef.current) return;
    setNotice("");
    if (townRef.current) setMenuOpen(true);
  }

  function dispatch(action: Action) {
    // Encerrar a semana com pendência: mostra antes o que a virada vai cobrar e, uma vez por semana (até o jogador pedir
    // para não ser perguntado), quantas horas sobram. Sem nada disso (ou sem poder agir, caso em que as regras recusam)
    // segue direto, como sempre.
    if (action.type === "EndWeek" && !walkRef.current && view.canAct) {
      const hours = leftover.ask && view.hours > 0;
      if (hours || previewWeekEnd(view.player, view.week).pending) {
        setConfirmingEnd({ hours });
        if (hours) leftover.onAsked();
        return;
      }
    }
    perform(action);
  }

  function perform(action: Action) {
    if (walkRef.current) {
      setNotice("Aguarde o boneco chegar.");
      return;
    }
    // Encerrar a semana (do mapa ou do rodapé do menu do lugar) fecha o menu: a semana seguinte começa no mapa.
    if (action.type === "EndWeek") setMenuOpen(false);
    // Na cidade, “caminhar” para o lugar onde já se está abre o menu dele (sem gastar nada).
    if (isTown && action.type === "Walk" && action.to === view.placeId) {
      setMenuOpen(true);
      setNotice("");
      return;
    }
    // A regra é a de sempre (`step` com `by`: se a vez não for dele, recusa sem mudar nada); depois os bots jogam os
    // deles pelas mesmas regras (e o ε do PRNG) e a sessão decide se o aparelho passa de mão.
    react(onAct({ ...action, by: view.viewer }));
  }

  /** O que a jogada fez na tela (a caminhada, o menu): na hora (local) ou quando o resultado chega (online). */
  function react(events: readonly GameEvent[]) {
    // A semana deste jogador encerrou sozinha (semana cheia): o aviso fica na tela até a próxima jogada.
    const full = events.some((event) => event.type === "TurnEnded" && event.auto === true && event.player === view.viewer);
    fullRef.current = full;
    const promoted = events.find((event) => event.type === "ActionDone" && event.promoted && event.player === view.viewer);
    if (isTown && !ownTurn && promoted?.type === "ActionDone") setPromotion(promoted);
    setNotice(full ? SEMANA_CHEIA : "");

    // Só a caminhada deste jogador anima (os bots jogam depois dele nos mesmos eventos).
    const walked = events.find((event) => event.type === "Walked" && event.player === view.viewer);
    if (walked) {
      setMenuOpen(false);
      setSelectedId(null);
    }
    const reduced = walked ? prefersReducedMotion() : false;
    if (walked?.type === "Walked" && animate && Stage && (!reduced || isTown)) {
      // Cama luxuosa na cobertura: quando o desconto vale, a caminhada anima mais rápido (as horas vêm das regras).
      // Ônibus e carro também aceleram a animação (só visual; o tempo vem das regras).
      const kind = walkKindOf(walked);
      const modeFactor = walked.mode ? balance.transport.animation[walked.mode as "bus" | "car"] : 1;
      const rawMs = Math.round(walkDurationFor(viewName, walked.from, walked.to, kind) * (walked.fast ? FAST_WALK_FACTOR : 1) * modeFactor);
      // Movimento reduzido: nada desliza. Na cidade o peão salta para o destino (e o veículo e o elevador só aparecem),
      // por pouco tempo. Nas outras vistas, o peão aparece diretamente no destino.
      const durationMs = reduced ? Math.min(rawMs, REDUCED_MOTION_MS) : rawMs;
      const anim: WalkAnim = {
        id: ++walkId.current,
        from: walked.from,
        to: walked.to,
        startedAt: performance.now(),
        durationMs,
        kind,
        reduced,
      };
      walkRef.current = anim;
      setWalk(anim);
      clearTimeout(timer.current);
      timer.current = setTimeout(endWalk, durationMs);
    } else if (walked && isTown && !full) {
      setMenuOpen(true);
    }
  }

  // Online: a jogada volta do servidor depois; cada lote novo anima como a jogada local.
  const arrivedN = useRef(arrived?.n ?? 0);
  useEffect(() => {
    if (!arrived || arrived.n === arrivedN.current) return;
    arrivedN.current = arrived.n;
    if (walkRef.current) return;
    react(arrived.events);
  });

  function stayAndPlan() {
    setConfirmingEnd(null);
  }

  function endWeekAnyway() {
    setConfirmingEnd(null);
    perform({ type: "EndWeek" });
  }

  function switchView(name: string) {
    const next = new URLSearchParams(location);
    next.set("view", name);
    const search = `?${next.toString()}`;
    window.history.replaceState(null, "", search);
    onLocation(search);
  }

  function testAction() {
    const current = destinationsFor(view).find((destination) => destination.isCurrent)?.place;
    const label = (current && labelOf?.(current.id)) ?? current?.label;
    setNotice(`Ação de teste em ${label}: ainda sem efeito nas regras.`);
  }

  const flow = {
    promotion: promotion ? { event: promotion, onClose: () => setPromotion(null) } : undefined,
    summaryDue,
    onAckSummary,
    onNewGame,
    scoreboardOpen,
    onToggleScoreboard: () => setScoreboardOpen((open) => !open),
    onCloseScoreboard: () => setScoreboardOpen(false),
    endWeek: confirmingEnd
      ? {
          preview: previewWeekEnd(view.player, view.week),
          ...(confirmingEnd.hours ? { hoursLeft: view.hours, skipLeftover: leftover.skip, onSkipLeftover: leftover.onSkip } : {}),
          onStay: stayAndPlan,
          onConfirm: endWeekAnyway,
        }
      : undefined,
    // Com 2+ humanos a tela diz de quem é a vez (o nome vem da projeção do próprio jogador).
    playerLabel: humans >= 2 ? view.player.name : undefined,
    ownTurn,
    onOpenSaves: saves && (() => { saves.onOpen(); setSavesOpen(true); }),
    lastChanceDue,
    onAckLastChance: () => setLastChanceSeen(true),
    turns,
    onWatch,
    botReplay,
    catchUp,
    score,
    presence,
  };

  // Aviso de salvamento (falha ao gravar ou outra aba mais recente): fora das vistas, só enquanto o jogo está na tela.
  const warning = saveWarning && <p className="save-warning" role="status" data-notice={saveWarning}>{saveWarnings[saveWarning]}</p>;
  // Jogos salvos: na cidade e nas vistas A e C, dentro da raiz da partida (os estilos dos diálogos valem só lá).
  const slots = saves && savesOpen && (
    <SlotsDialog
      week={view.week}
      weeks={view.weeks}
      entries={saves.entries}
      canSave
      loadReplaces
      notice={saves.notice}
      onSave={saves.onSave}
      onLoad={(slot) => { setSavesOpen(false); saves.onLoad(slot); }}
      onDelete={saves.onDelete}
      onDownload={saves.onDownload}
      onClose={() => setSavesOpen(false)}
    />
  );

  if (!Stage) {
    return (
      <>
        <NullView state={view} events={events} destinations={destinationsFor(view)} dispatch={dispatch} flow={flow} />
        {warning}
        {slots}
      </>
    );
  }

  return (
    <>
    <Prototype
      Stage={Stage}
      viewName={viewName}
      labelOf={labelOf}
      state={view}
      events={events}
      destinations={destinationsFor(view)}
      flow={flow}
      dispatch={dispatch}
      selectedId={isTown ? selectedId : undefined}
      onSelect={isTown ? setSelectedId : undefined}
      walk={walk}
      outfit={outfit}
      notice={notice}
      debug={debug}
      onSwitchView={switchView}
      onOutfit={onOutfit}
      onTestAction={testAction}
      menuOpen={isTown && menuOpen}
      onOpenMenu={() => !walkRef.current && setMenuOpen(true)}
      onCloseMenu={() => setMenuOpen(false)}
      onSkipWalk={endWalk}
      overlay={slots}
    />
    {warning}
    </>
  );
}

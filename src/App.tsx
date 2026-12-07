import { lazy, useEffect, useMemo, useRef, useState } from "react";
import balance from "../content/balance.json";
import {
  ackSummary, act, acceptHandoff, backToSetup, catchUpFor, configureSeats, humanSlots, lastTurnsFor, logTurns, newTurnLog, openingTurnLog,
  previewWeekEnd, publicTurn, screenOf, sessionFromGame, setupSession, soloSeats, startSession,
} from "../rules";
import { normalizeSaveName } from "../rules";
import type { Action, CatchUp, GameEvent, GameState, GameView, Seats, Session, TurnLog, TurnRecord } from "../rules";
import { stageViewAt } from "../viewkit/replay";
import { Replay } from "../views/replay/Replay";
import { destinationsFor, selectView } from "../viewkit";
import { blockedReasons, downloadName, downloadText } from "../viewkit/save";
import type { SaveLoad, SaveStore, SaveWrite, SlotEntry } from "../viewkit/save";
import type { AccountController } from "../viewkit/account";
import { useSound } from "../viewkit/sound";
import { REDUCED_MOTION_MS, walkDurationFor } from "../viewkit/routes";
import { townLabelOf } from "../viewkit/town";
import { hudScoreFromView } from "../viewkit/scoreHud";
import type { HudScore } from "../viewkit/scoreHud";
import type { Outfit } from "../viewkit/scene";
import { prefersReducedMotion, walkKindOf } from "../viewkit/walk";
import type { WalkAnim } from "../viewkit/walk";
import { EndScreen, PassScreen, SetupScreen, SummaryScreen } from "../views/hotseat/HotSeat";
import type { SetupSave } from "../views/hotseat/HotSeat";
import { AccountDock, MenuAccount, RewardToasts } from "../views/account/AccountPanel";
import { MainMenu } from "../views/menu/MainMenu";
import { seatsForMode } from "../viewkit/menu";
import type { MenuMode } from "../viewkit/menu";
import { onlineAvailable } from "../viewkit/online";
import { FeedbackProvider, useFeedbackHost } from "../views/feedback/FeedbackLayer";
import { NullView } from "../views/null/NullView";
import { SlotsDialog } from "../views/save/Saves";
import type { SlotsPanelProps } from "../views/save/Saves";
import { Prototype } from "./Prototype";
import type { StageComponent } from "./Prototype";

// A cidade aprovada é a vista padrão (URL sem ?view). As outras só entram no bundle quando escolhidas:
// ?view=a, ?view=c; ?view=null (ou nome desconhecido) abre a vista de lista.
const stages = new Map<string, StageComponent>([
  ["cidade", lazy(() => import("../views/town/TownView"))],
  ["a", lazy(() => import("../views/a/AView"))],
  ["c", lazy(() => import("../views/c/CView"))],
]);

/** Fator da duração da caminhada quando o bônus da cama luxuosa se aplica (só animação, não muda horas). */
export const FAST_WALK_FACTOR = 0.6;

interface AppProps {
  readonly search: string;
  readonly seed: number;
  /** Falso nos testes: desliga a animação de caminhada (as regras já descontaram as horas). */
  readonly animate?: boolean;
  /** Estado de partida para retomar (testes, futuro salvamento). Sem ele, começa uma partida nova com `seed`. */
  readonly initialState?: GameState;
  /** Semente do “Novo jogo” (padrão: aleatória). Testes injetam uma fixa. */
  readonly nextSeed?: () => number;
  /**
   * Hot-seat: abre a configuração dos lugares antes da partida e a ela volta no “Novo jogo” (mantendo a escolha).
   * Sem isto (testes, a partida solo direta) o jogo começa na hora com `seats` (padrão: a partida solo de sempre).
   */
  readonly withSetup?: boolean;
  /**
   * Menu inicial antes de "Quem joga?" (o jogo no navegador). Vale junto com `withSetup`; sem ele (testes, vistas
   * isoladas) a configuração continua sendo a primeira tela.
   */
  readonly withMenu?: boolean;
  /** Lugares iniciais (humano/bot e nomes). Padrão: a configuração padrão na tela de configuração, a solo sem ela. */
  readonly seats?: Seats;
  /**
   * Salvamento local de partidas solo neste aparelho. Com ele a configuração oferece “Continuar partida” e cada jogada
   * aceita é gravada; sem ele (testes, vistas isoladas) nada é lido nem gravado.
   */
  readonly saves?: SaveStore;
  /**
   * Contas opcionais (XP e conquistas no servidor). Sem ele (testes, vistas isoladas) o jogo é o de sempre. O
   * controlador só LÊ a sessão depois de cada transição e nunca muda a partida.
   */
  readonly accounts?: AccountController;
  /** Entrega um texto ao jogador como arquivo (baixar o save). Padrão: o download do navegador; testes injetam um duplo. */
  readonly download?: (filename: string, text: string) => void;
  /**
   * Mostrar a vez dos bots (replay) logo depois que jogam, na vista da cidade. Padrão: o mesmo de `animate` (os testes
   * que desligam a animação também pulam o replay automático; o “Ver turno de X” do placar continua valendo).
   */
  readonly watchBots?: boolean;
}

/**
 * Sessão e o que a última jogada produziu (só para a mensagem da interface; some quando o aparelho passa de mão). `log`
 * é a gravação das vezes (fica só na memória, como a sessão; a tela só recebe a versão pública das vezes dos outros).
 */
interface Store {
  readonly session: Session;
  readonly events: readonly GameEvent[];
  readonly log: TurnLog | null;
}

/** Gravação de uma partida que começa agora, já com a vez dos bots que jogaram antes do primeiro humano. */
function openingLog(started: { readonly session: Session; readonly events: readonly GameEvent[] }): { readonly log: TurnLog | null; readonly finished: readonly TurnRecord[] } {
  const game = started.session.game;
  if (!game) return { log: null, finished: [] };
  return logTurns(openingTurnLog(game), started.events);
}

function randomSeed(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0];
}

function openingStore(props: AppProps): Store {
  if (props.initialState) {
    const session = sessionFromGame(props.initialState, props.seed);
    return { session, events: [], log: session.game && newTurnLog(session.game) };
  }
  if (props.withSetup) return { session: setupSession(props.seats, props.seed), events: [], log: null };
  const started = startSession(setupSession(props.seats ?? soloSeats(), props.seed));
  return { session: started.session, events: [], log: openingLog(started).log };
}

/**
 * Pergunta das horas sobrando ao encerrar a semana, por jogador humano (só estado de tela, nunca das regras): quem pediu
 * para não ser perguntado de novo nesta partida e a última semana em que cada um já foi perguntado.
 */
interface LeftoverAsk {
  readonly skip: readonly number[];
  readonly asked: Readonly<Record<number, number>>;
}

const freshLeftover: LeftoverAsk = { skip: [], asked: {} };

/** O que a `Play` de um jogador precisa da pergunta das horas sobrando. */
interface LeftoverProps {
  /** A pergunta ainda vale nesta semana para este jogador. */
  readonly ask: boolean;
  /** “Não perguntar de novo” marcado. */
  readonly skip: boolean;
  /** A pergunta foi feita (não volta nesta semana). */
  readonly onAsked: () => void;
  readonly onSkip: (skip: boolean) => void;
}

/** Vezes de outros jogadores na fila do replay (já na versão pública) e o título do que se vê. */
interface ReplayQueue {
  readonly turns: readonly TurnRecord[];
  readonly kicker: string;
}

/** Aviso sobre o salvamento durante a partida: gravação que falhou, outra aba mais recente, ou conteúdo atualizado ao continuar. */
type SaveNotice = Exclude<SaveWrite, "saved"> | "updated";

const saveWarnings: Readonly<Record<SaveNotice, string>> = {
  failed: "Não foi possível salvar neste aparelho: a partida continua só nesta aba.",
  conflict: "Outra aba salvou uma partida mais recente neste aparelho. Esta aba não vai sobrescrevê-la, então o progresso daqui não está sendo salvo.",
  updated: "O jogo foi atualizado desde que você salvou. Sua partida continua com as regras de agora.",
};

/** O que a configuração mostra do salvamento: só semana e modo (sem a sessão, que tem os segredos). */
const offerOf = (load: SaveLoad): SetupSave => {
  if (load.kind === "ok") return { kind: "ok", info: load.info };
  if (load.kind === "corrupt" || load.kind === "unsupported" || load.kind === "not_solo") return { kind: load.kind, reasons: blockedReasons(load.refusal, load.problems) };
  return { kind: load.kind };
};

/** O que o menu de jogos salvos precisa do App durante a partida (só a partida solo tem). */
interface SavesUi extends Omit<SlotsPanelProps, "canSave" | "loadReplaces"> {
  /** O menu foi aberto: relê os espaços. */
  readonly onOpen: () => void;
}

export function App(props: AppProps) {
  const { search, animate = true, nextSeed = randomSeed, withSetup = false, withMenu = false, saves, accounts, download = downloadText, watchBots = animate } = props;
  // A sessão (hot-seat) guarda o GameState completo, com os segredos, só na memória. A interface só lê `screenOf`:
  // vistas e HUD recebem a projeção `viewFor` do humano com o aparelho; só `onAct` chama as regras.
  const [store, setStore] = useState<Store>(() => openingStore(props));
  const storeRef = useRef(store);
  const sound = useSound();
  // Retorno das ações (som e animação). `feedback.fire` serve a qualquer jogada já resolvida, com ou sem clique.
  const feedback = useFeedbackHost(sound);
  // Última semana cujo resumo o jogador já viu (só a partida de 1 humano; com 2+ o resumo é uma fase da sessão).
  const [seenWeek, setSeenWeek] = useState(0);
  const seenWeekRef = useRef(0);
  // O que há guardado, lido ao abrir e ao voltar à configuração (nunca durante a partida).
  const [saved, setSaved] = useState<SaveLoad | null>(() => saves?.load() ?? null);
  const [saveWarning, setSaveWarning] = useState<SaveNotice | null>(null);
  // Os três espaços de jogos salvos (lidos ao abrir a configuração e o menu) e o resultado da última ação neles.
  const [slots, setSlots] = useState<readonly SlotEntry[] | null>(() => saves?.slots() ?? null);
  const [slotNotice, setSlotNotice] = useState("");
  const [location, setLocation] = useState(search);
  const [outfit, setOutfit] = useState<Outfit>("a");
  // Contador de partidas: cada partida (e cada humano) monta o `Play` do zero, sem restos de menu, destino ou animação.
  const [gameNo, setGameNo] = useState(0);
  // Menu inicial: só antes da configuração, quando o App foi aberto com ele. Sair dele nunca muda a partida.
  const [atMenu, setAtMenu] = useState(() => withMenu && withSetup && !props.initialState);
  // Replay da vez de outros jogadores (bots logo depois de jogar; qualquer um pelo “Ver turno de X”). Só tela: nada aqui
  // muda o jogo nem gasta horas.
  const [replay, setReplay] = useState<ReplayQueue | null>(null);
  // Hot-seat: o que aconteceu com quem acabou de receber o aparelho desde a última vez dele (só depois do “Sou eu”).
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const [leftover, setLeftoverState] = useState<LeftoverAsk>(freshLeftover);
  const leftoverRef = useRef(leftover);

  function commit(session: Session, events: readonly GameEvent[], log: TurnLog | null = storeRef.current.log) {
    storeRef.current = { session, events, log };
    setStore(storeRef.current);
    accounts?.observe(session);
  }

  /** Vista da URL: o replay automático é da cidade (as outras vistas mostram a vez dos outros pelo placar, em lista). */
  const viewParam = new URLSearchParams(location).get("view") ?? "cidade";

  /** Bots que acabaram de jogar: a vez deles passa na tela (se o replay automático vale aqui). */
  function watchFinished(finished: readonly TurnRecord[], holder: number | null) {
    const others = finished.filter((turn) => turn.player !== holder && turn.kind === "bot");
    if (watchBots && viewParam === "cidade" && others.length > 0) setReplay({ turns: others.map(publicTurn), kicker: "Vez dos bots" });
  }

  function setLeftover(next: LeftoverAsk) {
    leftoverRef.current = next;
    setLeftoverState(next);
  }

  /** Na partida solo, a preferência do único humano vai junto no salvamento. */
  function soloSkip(session: Session): boolean {
    const humans = humanSlots(session.seats);
    return humans.length === 1 && leftoverRef.current.skip.includes(humans[0]);
  }

  function markSeen(week: number) {
    seenWeekRef.current = week;
    setSeenWeek(week);
  }

  /**
   * Grava a partida após uma transição aceita ou ao ocultar a página. Nunca é
   * chamada ao montar ou renderizar. Recusas de ações não gravam. Falha de gravação ou outra aba mais recente: o jogo
   * segue na aba, com aviso.
   */
  function persist(session: Session, onSaved: SaveNotice | null = null) {
    if (!saves) return;
    const outcome = saves.write(session, seenWeekRef.current, soloSkip(session));
    setSaveWarning(outcome === "saved" ? onSaved : outcome);
  }

  // Grava de novo ao esconder ou fechar a aba, para nada ficar para trás (a gravação já acontece a cada ação e a cada
  // turno; aqui só entra o que ainda não estiver no armazenamento, e o texto igual ao guardado não é regravado).
  useEffect(() => {
    if (!saves) return;
    const flush = () => persist(storeRef.current.session);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [saves]);

  /** Abre uma partida lida do armazenamento (o salvamento automático ou um espaço) sem jogar nada. */
  function open(load: Extract<SaveLoad, { kind: "ok" }>) {
    markSeen(load.seenWeek);
    const humans = humanSlots(load.session.seats);
    setLeftover(load.skipLeftover && humans.length === 1 ? { skip: [humans[0]], asked: {} } : freshLeftover);
    setSaveWarning(load.contentChanged ? "updated" : null);
    setGameNo((n) => n + 1);
    setReplay(null);
    setCatchUp(null);
    commit(load.session, [], load.session.game && newTurnLog(load.session.game));
    accounts?.gameResumed(load.session);
  }

  /** “Continuar partida” (só a solo): relê e revalida o save na hora (outra aba pode tê-lo mudado) e abre a sessão sem jogar nada. */
  function onResume() {
    const load = saves?.load();
    if (load?.kind !== "ok") {
      setSaved(load ?? null);
      return;
    }
    open(load);
  }

  const refreshSlots = () => setSlots(saves?.slots() ?? null);

  /** Menu → "Quem joga?" já com os lugares do modo (sozinho ou com amigos); tudo continua editável lá. */
  function fromMenu(mode: MenuMode) {
    const { session } = storeRef.current;
    commit(configureSeats(session, seatsForMode(mode, session.seats, session.seed)), []);
    setAtMenu(false);
  }

  /** Menu → “Continuar partida”: relê o save; se ele não abrir mais, a configuração mostra o motivo. */
  function resumeFromMenu() {
    setAtMenu(false);
    onResume();
  }

  /** Salva a partida atual num espaço (o jogador já confirmou, se havia algo lá). */
  function onSaveSlot(slot: number, name: string) {
    if (!saves) return;
    const label = normalizeSaveName(name) ?? `Partida ${slot}`;
    const outcome = saves.saveSlot(slot, storeRef.current.session, seenWeekRef.current, label, soloSkip(storeRef.current.session));
    setSlotNotice(outcome === "saved" ? `Jogo salvo no espaço ${slot}.` : "Não foi possível salvar neste aparelho.");
    refreshSlots();
  }

  /** Carrega um espaço como a partida atual e já a grava como o salvamento automático (a próxima recarga volta a ela). */
  function onLoadSlot(slot: number) {
    const load = saves?.loadSlot(slot);
    if (load?.kind !== "ok") {
      setSlotNotice("Esse jogo salvo não pode ser carregado.");
      refreshSlots();
      return;
    }
    open(load);
    setSlotNotice("");
    persist(load.session, load.contentChanged ? "updated" : null);
  }

  function onDeleteSlot(slot: number) {
    const outcome = saves?.deleteSlot(slot);
    setSlotNotice(outcome === "deleted" ? `Espaço ${slot} apagado.` : "Não foi possível apagar neste aparelho.");
    refreshSlots();
  }

  /** Baixa o texto guardado, exatamente como está (o salvamento automático, ou um espaço). */
  function onDownloadSave(slot: number | null) {
    const text = slot === null ? saves?.raw() : saves?.slotRaw(slot);
    if (text) download(downloadName(slot), text);
  }

  /** Ação do humano com o aparelho; devolve o que as regras (e os bots) fizeram. Quem passa de mão limpa a mensagem. */
  function onAct(action: Action): readonly GameEvent[] {
    const before = storeRef.current.session;
    const result = act(before, action);
    const logged = storeRef.current.log && result.session !== before ? logTurns(storeRef.current.log, result.events, before.game) : null;
    commit(result.session, result.session.phase === "playing" ? result.events : [], logged?.log ?? storeRef.current.log);
    if (logged) watchFinished(logged.finished, before.holder);
    if (result.session !== before) persist(result.session);
    // Retorno (som e animação): só pelos eventos de quem estava com o aparelho (`holder`); eventos de bots (outro
    // `player`) nunca são gatilho. A recusa de uma ação também responde (som curto de “não” e tremor). O fim da partida
    // vem do estado depois da jogada. Quem passa de mão não toca nada aqui: a passagem e o resumo nem têm botão de som.
    if (before.holder !== null) {
      const player = before.game?.players[before.holder];
      feedback.api.fire({
        events: result.events,
        player: before.holder,
        before: player ? { cash: player.cash, bank: player.bank, debt: player.debt } : null,
        gameEnded: result.session.game?.phase === "ended",
      });
    }
    // O aparelho vai passar de mão (passagem ou resumo público): o som já tocou, mas nada da jogada anterior (os números
    // de mão, banco e atributos) fica voando por cima da tela seguinte.
    if (result.session.phase !== "playing") feedback.api.clear();
    return result.events;
  }

  function startNow(seed?: number) {
    const started = startSession(storeRef.current.session, seed);
    if (started.refusal) return;
    markSeen(0);
    const opening = openingLog(started);
    commit(started.session, [], opening.log);
    watchFinished(opening.finished, null);
    persist(started.session);
    accounts?.gameStarted(started.session);
  }

  /** Novo jogo: com configuração, volta a ela (mesmos lugares); sem, recomeça já com os mesmos lugares. */
  function onNewGame() {
    markSeen(0);
    setLeftover(freshLeftover);
    setGameNo((n) => n + 1);
    const setup = backToSetup(storeRef.current.session, nextSeed());
    setReplay(null);
    setCatchUp(null);
    commit(setup, [], null);
    setSaveWarning(null);
    setSlotNotice("");
    if (saves) {
      setSaved(saves.load());
      refreshSlots();
    }
    if (!withSetup) startNow();
  }

  /** O resumo da semana (1 humano) foi visto: o save guarda isso para ele não reaparecer ao continuar. */
  function onAckSummary(week: number) {
    markSeen(week);
    persist(storeRef.current.session);
  }

  /** Resumo visto ou passagem aceita: transição da sessão; grava só se a sessão mudou. */
  function accept(result: { readonly session: Session; readonly refusal?: unknown }) {
    const changed = result.session !== storeRef.current.session;
    commit(result.session, []);
    if (changed) persist(result.session);
  }

  /** “Sou eu”: o próximo humano recebe o aparelho e, se já jogou antes, vê o que mudou para ele desde então. */
  function acceptPass() {
    const result = acceptHandoff(storeRef.current.session);
    accept(result);
    const { game, holder, seats } = result.session;
    const log = storeRef.current.log;
    if (result.refusal || !game || holder === null || !log || humanSlots(seats).length < 2) return;
    setCatchUp(catchUpFor(log, holder, game.players[holder]));
  }

  /** A pergunta das horas sobrando de um jogador humano: vale uma vez por semana, até ele pedir para não ser perguntado. */
  function leftoverFor(player: number, week: number): LeftoverProps {
    const skip = leftover.skip.includes(player);
    return {
      ask: !skip && leftover.asked[player] !== week,
      skip,
      onAsked: () => setLeftover({ ...leftoverRef.current, asked: { ...leftoverRef.current.asked, [player]: week } }),
      onSkip: (value) => {
        const others = leftoverRef.current.skip.filter((slot) => slot !== player);
        setLeftover({ ...leftoverRef.current, skip: value ? [...others, player] : others });
        persist(storeRef.current.session);
      },
    };
  }

  /** “Ver turno de X”: a última vez de outro jogador, na versão pública. Não gasta horas de ninguém. */
  function watchTurn(viewer: number, player: number) {
    const log = storeRef.current.log;
    const turn = log ? lastTurnsFor(log, viewer).find((entry) => entry.player === player) : undefined;
    if (turn) setReplay({ turns: [turn], kicker: "Última vez" });
  }

  const screen = screenOf(store.session);
  // Feed do placar: a versão pública da última vez de cada outro jogador (só muda quando a gravação ou o aparelho mudam).
  const feedViewer = screen.kind === "play" ? screen.view.viewer : -1;
  const feed = useMemo(() => (store.log && feedViewer >= 0 ? lastTurnsFor(store.log, feedViewer) : []), [store.log, feedViewer]);
  const loadReplacesAutosave = saved?.kind === "ok"
    ? !saved.info.ended
    : saved?.kind === "unsupported" || saved?.kind === "corrupt" || saved?.kind === "not_solo";
  const savesUi: SavesUi | undefined = saves && slots
    ? {
        entries: slots,
        notice: slotNotice,
        onOpen: refreshSlots,
        onSave: onSaveSlot,
        onLoad: onLoadSlot,
        onDelete: onDeleteSlot,
        onDownload: onDownloadSave,
      }
    : undefined;
  return (
    <FeedbackProvider api={feedback.api}>
      {replay ? renderReplay(replay) : renderScreen()}
      {accounts && <RewardToasts controller={accounts} />}
      {feedback.layer}
    </FeedbackProvider>
  );

  function renderReplay(queue: ReplayQueue) {
    const town = viewParam === "cidade";
    return (
      <Replay
        key={`${gameNo}:${queue.turns.map((turn) => `${turn.player}.${turn.week}`).join(",")}`}
        turns={queue.turns}
        Stage={town ? (stages.get("cidade") ?? null) : null}
        stageView={stageViewAt}
        reduced={prefersReducedMotion()}
        labelOf={town ? townLabelOf : undefined}
        kicker={queue.kicker}
        onDone={() => setReplay(null)}
      />
    );
  }

  function renderScreen() {
  switch (screen.kind) {
    case "setup":
      if (atMenu) {
        const resume = saved?.kind === "ok" && !saved.info.ended ? { week: saved.info.week, weeks: saved.info.weeks } : undefined;
        return (
          <MainMenu
            resume={resume}
            online={onlineAvailable()}
            account={accounts && <MenuAccount controller={accounts} seats={screen.seats} />}
            onSolo={() => fromMenu("solo")}
            onFriends={() => fromMenu("friends")}
            onResume={resumeFromMenu}
          />
        );
      }
      return (
        <>
        <SetupScreen
          seats={screen.seats}
          seed={screen.seed}
          refusal={screen.refusal}
          save={saved ? offerOf(saved) : undefined}
          slots={savesUi && { ...savesUi, canSave: false, loadReplaces: loadReplacesAutosave }}
          onDownload={() => onDownloadSave(null)}
          onResume={onResume}
          onChange={(seats) => commit(configureSeats(storeRef.current.session, seats), [])}
          onStart={() => startNow()}
          onMenu={withMenu ? () => setAtMenu(true) : undefined}
        />
        {accounts && <AccountDock controller={accounts} seats={screen.seats} />}
        </>
      );
    case "pass":
      return <PassScreen to={screen.to} reason={screen.reason} onAccept={acceptPass} />;
    case "summary":
      return <SummaryScreen week={screen.week} weeks={screen.weeks} summary={screen.summary} bots={screen.bots} onContinue={() => accept(ackSummary(storeRef.current.session))} />;
    case "play":
      if (screen.view.shared) return <EndScreen view={screen.view} onNewGame={onNewGame} />;
      return (
        <Play
          // Cada humano tem a sua montagem: o estado de tela (menu, destino, placar) nunca passa de uma vez para a outra.
          key={`${gameNo}:${screen.view.viewer}`}
          view={screen.view}
          humans={screen.humans}
          events={store.events}
          animate={animate}
          location={location}
          outfit={outfit}
          seenWeek={seenWeek}
          onAct={onAct}
          saveWarning={saveWarning}
          saves={screen.humans < 2 ? savesUi : undefined}
          onAckSummary={() => onAckSummary(screen.view.lastSummary?.week ?? 0)}
          onNewGame={onNewGame}
          onLocation={setLocation}
          onOutfit={setOutfit}
          turns={feed}
          onWatch={(player) => watchTurn(screen.view.viewer, player)}
          leftover={leftoverFor(screen.view.viewer, screen.view.week)}
          score={hudScoreFromView(screen.view)}
          catchUp={catchUp?.player === screen.view.viewer ? { data: catchUp, onClose: () => setCatchUp(null) } : undefined}
        />
      );
  }
  }
}

interface PlayProps {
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
  /** Resumo do que mudou desde a última vez deste jogador (hot-seat). */
  readonly catchUp?: { readonly data: CatchUp; readonly onClose: () => void };
  /** Pergunta das horas sobrando ao encerrar a semana (preferência deste jogador). */
  readonly leftover: LeftoverProps;
  /** Pontos, posição e efeitos deste jogador para o HUD. */
  readonly score?: HudScore;
}

/** A partida de quem está com o aparelho: a vista escolhida, o HUD e os diálogos do fluxo, tudo sobre `view`. */
function Play({ view, humans, events, animate, location, outfit, seenWeek, saveWarning, saves, onAct, onAckSummary, onNewGame, onLocation, onOutfit, turns, onWatch, catchUp, leftover, score }: PlayProps) {
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const [walk, setWalk] = useState<WalkAnim | null>(null);
  const walkRef = useRef<WalkAnim | null>(null);
  const walkId = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [notice, setNotice] = useState("");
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
  const endButton = useRef<HTMLElement | null>(null);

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
  townRef.current = isTown;
  useEffect(() => () => clearTimeout(timer.current), []);

  function endWalk() {
    walkRef.current = null;
    setWalk(null);
    setNotice("");
    if (townRef.current) setMenuOpen(true);
  }

  function dispatch(action: Action) {
    // Encerrar a semana com pendência: mostra antes o que a virada vai cobrar e, uma vez por semana (até o jogador pedir
    // para não ser perguntado), quantas horas sobram. Sem nada disso (ou sem poder agir, caso em que as regras recusam)
    // segue direto, como sempre.
    if (action.type === "EndWeek" && !walkRef.current && view.canAct) {
      const hours = leftover.ask && view.hours > 0;
      if (hours || previewWeekEnd(view.player).pending) {
        endButton.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
    const events = onAct({ ...action, by: view.viewer });
    setNotice("");

    // Só a caminhada deste jogador anima (os bots jogam depois dele nos mesmos eventos).
    const walked = events.find((event) => event.type === "Walked" && event.player === view.viewer);
    if (walked) {
      setMenuOpen(false);
      setSelectedId(null);
    }
    if (walked?.type === "Walked" && animate && Stage) {
      // Cama luxuosa na cobertura: quando o desconto vale, a caminhada anima mais rápido (as horas vêm das regras).
      // Ônibus e carro também aceleram a animação (só visual; o tempo vem das regras).
      const kind = walkKindOf(walked);
      const reduced = prefersReducedMotion();
      const modeFactor = walked.mode ? balance.transport.animation[walked.mode as "bus" | "car"] : 1;
      const rawMs = Math.round(walkDurationFor(viewName, walked.from, walked.to, kind) * (walked.fast ? FAST_WALK_FACTOR : 1) * modeFactor);
      // Veículo e elevador, com movimento reduzido: só aparecem, por pouco tempo (a pé segue como sempre).
      const durationMs = reduced && kind !== "foot" ? Math.min(rawMs, REDUCED_MOTION_MS) : rawMs;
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
    } else if (walked && isTown) {
      setMenuOpen(true);
    }
  }

  function stayAndPlan() {
    setConfirmingEnd(null);
    endButton.current?.focus();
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
    summaryDue,
    onAckSummary,
    onNewGame,
    scoreboardOpen,
    onToggleScoreboard: () => setScoreboardOpen((open) => !open),
    onCloseScoreboard: () => setScoreboardOpen(false),
    endWeek: confirmingEnd
      ? {
          preview: previewWeekEnd(view.player),
          ...(confirmingEnd.hours ? { hoursLeft: view.hours, skipLeftover: leftover.skip, onSkipLeftover: leftover.onSkip } : {}),
          onStay: stayAndPlan,
          onConfirm: endWeekAnyway,
        }
      : undefined,
    // Com 2+ humanos a tela diz de quem é a vez (o nome vem da projeção do próprio jogador).
    playerLabel: humans >= 2 ? view.player.name : undefined,
    onOpenSaves: saves && (() => { saves.onOpen(); setSavesOpen(true); }),
    lastChanceDue,
    onAckLastChance: () => setLastChanceSeen(true),
    turns,
    onWatch,
    catchUp,
    score,
  };

  // Aviso de salvamento (falha ao gravar ou outra aba mais recente): fora das vistas, só enquanto o jogo está na tela.
  const warning = (
    <>
      {saveWarning && <p className="save-warning" role="status" data-notice={saveWarning}>{saveWarnings[saveWarning]}</p>}
      {saves && savesOpen && (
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
      )}
    </>
  );

  if (!Stage) {
    return (
      <>
        <NullView state={view} events={events} destinations={destinationsFor(view)} dispatch={dispatch} flow={flow} />
        {warning}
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
    />
    {warning}
    </>
  );
}


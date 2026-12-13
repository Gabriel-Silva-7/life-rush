import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ackSummary, act, acceptHandoff, backToSetup, careerLevel, catchUpFor, configureSeats, configureWeeks, defaultWeeks, humanSlots, lastTurnsFor, logTurns, newTurnLog, openingTurnLog,
  publicTurn, screenOf, sessionFromGame, setupSession, soloSeats, startSession, viewFor,
} from "../rules";
import { normalizeSaveName } from "../rules";
import type { Action, CatchUp, GameEvent, GameState, Seats, Session, TurnLog, TurnRecord } from "../rules";
import { clearPlaytime, createPlaytimeClock, readPlaytime, recordPlaytime } from "../viewkit/playtime";
import { stageViewAt } from "../viewkit/replay";
import { describeEvent } from "../viewkit/describe";
import { useSkipBotReplays } from "../viewkit/replayPreferences";
import type { BotTurn } from "../views/replay/BotTurns";
import { blockedReasons, downloadName, downloadText } from "../viewkit/save";
import type { SaveLoad, SaveStore, SlotEntry } from "../viewkit/save";
import type { AccountController } from "../viewkit/account";
import { townLabelOf } from "../viewkit/town";
import { hudScoreFromView } from "../viewkit/scoreHud";
import type { Outfit } from "../viewkit/scene";
import { prefersReducedMotion } from "../viewkit/walk";
import { AdoptionScreen, EndScreen, PassScreen, SetupScreen, SummaryScreen } from "../views/hotseat/HotSeat";
import type { SetupSave } from "../views/hotseat/HotSeat";
import { AccountDock, MenuAccount, RewardToasts } from "../views/account/AccountPanel";
import { MainMenu } from "../views/menu/MainMenu";
import { seatsForMode } from "../viewkit/menu";
import type { MenuMode } from "../viewkit/menu";
import { roomCodeFromSearch } from "../viewkit/live";
import type { LiveClient } from "../viewkit/live";
import type { OnlineEntry } from "../views/online/Online";
import type { OnlineStatus } from "../views/menu/MainMenu";
import { FeedbackProvider, useFeedbackHost } from "../views/feedback/FeedbackLayer";
import { useSound } from "../viewkit/sound";
import { BotTurns, Online, Play, Replay, stages, warmCityArt, warmGameCode, warmOnline } from "./screens";
import { LoadBoundary } from "../views/load/Load";
import type { LeftoverProps, SaveNotice, SavesUi } from "./Play";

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
  /**
   * Online ao vivo ("Convidar amigos"), só quando o build traz a API e a chave do online (ver viewkit/live). Sem ele o
   * botão nem aparece e um link `?sala=` abre o menu de sempre.
   */
  readonly live?: LiveClient;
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

/** Para onde um link abre o online: a entrada da sala, o aviso de link quebrado ou nada (menu). */
function entryFromSearch(search: string): OnlineEntry | null {
  const code = roomCodeFromSearch(search);
  if (code === null) return null;
  return typeof code === "string" ? { kind: "join", code } : { kind: "bad-link" };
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


/** Vezes de outros jogadores na fila do replay (já na versão pública) e o título do que se vê. */
type ReplayQueue =
  | { readonly kind: "bots"; readonly bots: readonly BotTurn[] }
  | { readonly kind: "manual"; readonly turns: readonly TurnRecord[] };

/** O que a configuração mostra do salvamento: só semana e modo (sem a sessão, que tem os segredos). */
const offerOf = (load: SaveLoad): SetupSave => {
  if (load.kind === "ok") return { kind: "ok", info: load.info };
  if (load.kind === "corrupt" || load.kind === "unsupported" || load.kind === "not_solo") return { kind: load.kind, reasons: blockedReasons(load.refusal, load.problems) };
  return { kind: load.kind };
};


export function App(props: AppProps) {
  const { search, animate = true, nextSeed = randomSeed, withSetup = false, withMenu = false, saves, accounts, live, download = downloadText, watchBots = animate } = props;
  // A sessão (hot-seat) guarda o GameState completo, com os segredos, só na memória. A interface só lê `screenOf`:
  // vistas e HUD recebem a projeção `viewFor` do humano com o aparelho; só `onAct` chama as regras.
  const [store, setStore] = useState<Store>(() => openingStore(props));
  const storeRef = useRef(store);
  const [playtimeClock] = useState(createPlaytimeClock);
  const [playtime, setPlaytime] = useState(() => withSetup ? readPlaytime() : []);
  const resumedWeek = useRef(props.initialState?.week);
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
  const closeReplay = useCallback(() => setReplay(null), []);
  const [skipBots, setSkipBots] = useSkipBotReplays();
  function skipAllReplays() {
    setSkipBots(true);
    closeReplay();
  }
  // Hot-seat: o que aconteceu com quem acabou de receber o aparelho desde a última vez dele (só depois do “Sou eu”).
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const [adoptionNotice, setAdoptionNotice] = useState("");
  const [leftover, setLeftoverState] = useState<LeftoverAsk>(freshLeftover);
  const leftoverRef = useRef(leftover);
  // Online ao vivo: as telas da sala (no lugar do menu) e se o servidor responde. Um link `?sala=` abre direto a entrada.
  const [online, setOnline] = useState<OnlineEntry | null>(() => (live && withMenu && withSetup && !props.initialState ? entryFromSearch(search) : null));
  const [liveStatus, setLiveStatus] = useState<OnlineStatus>("checking");
  useEffect(() => {
    if (!live) return;
    let current = true;
    void live.api.health().then((ok) => {
      if (current) setLiveStatus(ok ? "available" : "unavailable");
    });
    return () => {
      current = false;
    };
  }, [live]);

  function commit(session: Session, events: readonly GameEvent[], log: TurnLog | null = storeRef.current.log) {
    storeRef.current = { session, events, log };
    setStore(storeRef.current);
    accounts?.observe(session);
  }

  /** Vista da URL: o replay automático é da cidade (as outras vistas mostram a vez dos outros pelo placar, em lista). */
  const viewParam = new URLSearchParams(location).get("view") ?? "cidade";

  /** Bots que acabaram de jogar: a vez deles passa na tela (se o replay automático vale aqui). */
  function watchFinished(finished: readonly TurnRecord[], holder: number | null) {
    const game = storeRef.current.session.game;
    if (!watchBots || skipBots || viewParam !== "cidade" || !game) return;
    const bots = finished.filter((turn) => turn.player !== holder && turn.kind === "bot").map((turn) => ({
      turn: publicTurn(turn),
      portraitId: game.players[turn.player].portraitId,
      jobLevel: careerLevel(game.players[turn.player]),
    }));
    if (bots.length > 0) setReplay({ kind: "bots", bots });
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
    playtimeClock.finish();
    resumedWeek.current = load.session.game?.week;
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
    const now = performance.now();
    const result = act(before, action);
    if (withSetup && result.events.some((event) => event.type === "TurnEnded" && event.player === before.holder)) {
      const seconds = playtimeClock.finish(now);
      if (before.game?.week !== resumedWeek.current) setPlaytime(recordPlaytime(seconds));
      resumedWeek.current = undefined;
    }
    // O comprovante da adoção fica com quem acabou de jogar, antes das telas públicas.
    if (before.game && (result.session.phase === "passing" || result.session.phase === "summary")) {
      const { holder } = before;
      const adoption = result.events.find((event) => event.type === "ActionDone" && event.player === holder && event.pet);
      if (adoption && holder !== null) setAdoptionNotice(describeEvent(adoption, viewFor(before.game, holder)));
    }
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
        before: player ?? null,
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
    playtimeClock.finish();
    resumedWeek.current = undefined;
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
    if (turn) setReplay({ kind: "manual", turns: [turn] });
  }

  const unsavedHotSeat = store.session.game?.phase === "playing" && humanSlots(store.session.seats).length >= 2;
  useEffect(() => {
    if (!unsavedHotSeat) return;
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  }, [unsavedHotSeat]);

  const screen = screenOf(store.session);
  const playingOnMap = screen.kind === "play" && !replay && !adoptionNotice;
  const countingWeek = withSetup && playingOnMap && screen.view.phase === "playing" ? screen.view.week : null;
  const countingPlayer = countingWeek !== null ? store.session.holder : null;
  useEffect(() => {
    if (countingWeek === null || countingPlayer === null || countingWeek === resumedWeek.current) return;
    const visibility = () => playtimeClock.visible(!document.hidden);
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      playtimeClock.visible(false);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [countingWeek, countingPlayer, gameNo, playtimeClock]);
  const musicScene = playingOnMap ? (screen.view.phase === "ended" ? "finale" : "main") : "calm";
  useEffect(() => {
    if (!online) sound.setMusicScene(musicScene);
  }, [sound, online, musicScene]);
  // Feed do placar: a versão pública da última vez de cada outro jogador (só muda quando a gravação ou o aparelho mudam).
  const feedViewer = screen.kind === "play" ? screen.view.viewer : -1;
  const feed = useMemo(() => (store.log && feedViewer >= 0 ? lastTurnsFor(store.log, feedViewer) : []), [store.log, feedViewer]);
  // Com o menu na tela, o código da partida (e do online, quando existe) chega em segundo plano; na configuração, a
  // primeira tela da cidade também. Assim "Começar" não espera a rede, e nada disso atrasa o próprio menu.
  const choosing = screen.kind === "setup";
  useEffect(() => (choosing ? warmGameCode(viewParam) : undefined), [choosing, viewParam]);
  useEffect(() => (choosing && live ? warmOnline() : undefined), [choosing, live]);
  const seating = choosing && !atMenu;
  useEffect(() => (seating ? warmCityArt(viewParam) : undefined), [seating, viewParam]);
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
      <LoadBoundary label={replay ? "Carregando a vez dos outros…" : "Carregando a partida…"}>
        {adoptionNotice
          ? <AdoptionScreen notice={adoptionNotice} onContinue={() => setAdoptionNotice("")} />
          : replay ? renderReplay(replay) : renderScreen()}
      </LoadBoundary>
      {accounts && <RewardToasts controller={accounts} />}
      {feedback.layer}
    </FeedbackProvider>
  );

  function renderReplay(queue: ReplayQueue) {
    const town = viewParam === "cidade";
    const Stage = town ? stages.get("cidade") : undefined;
    if (queue.kind === "bots") {
      if (!Stage) return renderScreen();
      return (
        <BotTurns
          bots={queue.bots}
          Stage={Stage}
          reduced={prefersReducedMotion()}
          onDone={closeReplay}
          onSkipAll={skipAllReplays}
        />
      );
    }
    return (
      <Replay
        key={`${gameNo}:${queue.turns.map((turn) => `${turn.player}.${turn.week}`).join(",")}`}
        turns={queue.turns}
        Stage={Stage ?? null}
        stageView={stageViewAt}
        reduced={prefersReducedMotion()}
        labelOf={town ? townLabelOf : undefined}
        kicker="Última vez"
        onDone={closeReplay}
        onSkipAll={skipAllReplays}
      />
    );
  }

  function renderScreen() {
  switch (screen.kind) {
    case "setup":
      if (atMenu && live && online) {
        return <Online live={live} entry={online} defaultName={accounts?.getState().main?.displayName ?? ""} onExit={() => setOnline(null)} search={location} animate={animate} />;
      }
      if (atMenu) {
        const resume = saved?.kind === "ok" && !saved.info.ended ? { week: saved.info.week, weeks: saved.info.weeks } : undefined;
        return (
          <MainMenu
            resume={resume}
            online={live ? liveStatus : undefined}
            account={accounts && <MenuAccount controller={accounts} seats={screen.seats} />}
            onSolo={() => fromMenu("solo")}
            onFriends={() => fromMenu("friends")}
            onResume={resumeFromMenu}
            onOnline={() => setOnline({ kind: "start" })}
          />
        );
      }
      return (
        <>
        <SetupScreen
          seats={screen.seats}
          seed={screen.seed}
          refusal={screen.refusal}
          weeks={screen.weeks}
          onWeeks={(weeks) => commit(configureWeeks(storeRef.current.session, weeks), [])}
          playtime={{ records: playtime, onClear: () => setPlaytime(clearPlaytime()) }}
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
    case "pass": {
      const weeks = store.session.game?.weeks ?? defaultWeeks;
      const warning = screen.reason === "start" && weeks > defaultWeeks
        ? { weeks, humans: humanSlots(store.session.seats).length, records: playtime }
        : undefined;
      return <PassScreen to={screen.to} reason={screen.reason} onAccept={acceptPass} warning={warning} />;
    }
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
          botReplay={watchBots && viewParam === "cidade" ? { skip: skipBots, onChange: setSkipBots } : undefined}
          leftover={leftoverFor(screen.view.viewer, screen.view.week)}
          score={hudScoreFromView(screen.view)}
          catchUp={catchUp?.player === screen.view.viewer ? { data: catchUp, onClose: () => setCatchUp(null) } : undefined}
        />
      );
  }
  }
}

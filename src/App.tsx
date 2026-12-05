import { lazy, useEffect, useRef, useState } from "react";
import balance from "../content/balance.json";
import {
  ackSummary, act, acceptHandoff, backToSetup, configureSeats, defaultSeats, screenOf, sessionFromGame, setupSession,
  soloSeats, startSession,
} from "../rules";
import type { Action, GameEvent, GameState, GameView, Seats, Session } from "../rules";
import { destinationsFor, selectView } from "../viewkit";
import type { SaveLoad, SaveStore, SaveWrite } from "../viewkit/save";
import { useSound } from "../viewkit/sound";
import { walkDurationFor } from "../viewkit/routes";
import { townLabelOf } from "../viewkit/town";
import type { Outfit } from "../viewkit/scene";
import type { WalkAnim } from "../viewkit/walk";
import { EndScreen, PassScreen, SetupScreen, SummaryScreen } from "../views/hotseat/HotSeat";
import type { SetupSave } from "../views/hotseat/HotSeat";
import { NullView } from "../views/null/NullView";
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
  /** Lugares iniciais (humano/bot e nomes). Padrão: a configuração padrão na tela de configuração, a solo sem ela. */
  readonly seats?: Seats;
  /**
   * Salvamento local (uma partida, neste aparelho). Com ele a configuração oferece “Continuar partida” e cada jogada
   * aceita é gravada; sem ele (testes, vistas isoladas) nada é lido nem gravado.
   */
  readonly saves?: SaveStore;
}

/** Sessão e o que a última jogada produziu (só para a mensagem da interface; some quando o aparelho passa de mão). */
interface Store {
  readonly session: Session;
  readonly events: readonly GameEvent[];
}

function randomSeed(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0];
}

function openingStore(props: AppProps): Store {
  if (props.initialState) return { session: sessionFromGame(props.initialState, props.seed), events: [] };
  if (props.withSetup) return { session: setupSession(props.seats ?? defaultSeats(), props.seed), events: [] };
  const started = startSession(setupSession(props.seats ?? soloSeats(), props.seed));
  return { session: started.session, events: [] };
}

const saveWarnings: Readonly<Record<Exclude<SaveWrite, "saved">, string>> = {
  failed: "Não foi possível salvar neste aparelho: a partida continua só nesta aba.",
  conflict: "Outra aba salvou uma partida mais recente neste aparelho. Esta aba não vai sobrescrevê-la, então o progresso daqui não está sendo salvo.",
};

/** O que a configuração mostra do salvamento: só semana e modo (sem a sessão, que tem os segredos). */
const offerOf = (load: SaveLoad): SetupSave => (load.kind === "ok" ? { kind: "ok", info: load.info } : { kind: load.kind });

export function App(props: AppProps) {
  const { search, animate = true, nextSeed = randomSeed, withSetup = false, saves } = props;
  // A sessão (hot-seat) guarda o GameState completo, com os segredos, só na memória. A interface só lê `screenOf`:
  // vistas e HUD recebem a projeção `viewFor` do humano com o aparelho; só `onAct` chama as regras.
  const [store, setStore] = useState<Store>(() => openingStore(props));
  const storeRef = useRef(store);
  const sound = useSound();
  // Última semana cujo resumo o jogador já viu (só a partida de 1 humano; com 2+ o resumo é uma fase da sessão).
  const [seenWeek, setSeenWeek] = useState(0);
  const seenWeekRef = useRef(0);
  // O que há guardado, lido ao abrir e ao voltar à configuração (nunca durante a partida).
  const [saved, setSaved] = useState<SaveLoad | null>(() => saves?.load() ?? null);
  const [saveWarning, setSaveWarning] = useState<Exclude<SaveWrite, "saved"> | null>(null);
  const [location, setLocation] = useState(search);
  const [outfit, setOutfit] = useState<Outfit>("a");
  // Contador de partidas: cada partida (e cada humano) monta o `Play` do zero, sem restos de menu, destino ou animação.
  const [gameNo, setGameNo] = useState(0);

  function commit(session: Session, events: readonly GameEvent[]) {
    storeRef.current = { session, events };
    setStore(storeRef.current);
  }

  function markSeen(week: number) {
    seenWeekRef.current = week;
    setSeenWeek(week);
  }

  /**
   * Grava a partida DEPOIS de uma transição aceita (começar, jogada aceita, resumo visto, passagem aceita). Nunca é
   * chamada ao montar, ao renderizar nem em efeitos, e recusas não passam por aqui: o último progresso só muda quando a
   * sessão muda. Falha de gravação ou outra aba mais recente: o jogo segue na aba, com aviso.
   */
  function persist(session: Session) {
    if (!saves) return;
    const outcome = saves.write(session, seenWeekRef.current);
    setSaveWarning(outcome === "saved" ? null : outcome);
  }

  /** “Continuar partida” (só a solo): relê e revalida o save na hora (outra aba pode tê-lo mudado) e abre a sessão sem jogar nada. */
  function onResume() {
    const load = saves?.load();
    if (load?.kind !== "ok") {
      setSaved(load ?? null);
      return;
    }
    markSeen(load.seenWeek);
    setSaveWarning(null);
    setGameNo((n) => n + 1);
    commit(load.session, []);
  }

  /** Ação do humano com o aparelho; devolve o que as regras (e os bots) fizeram. Quem passa de mão limpa a mensagem. */
  function onAct(action: Action): readonly GameEvent[] {
    const before = storeRef.current.session;
    const result = act(before, action);
    commit(result.session, result.session.phase === "playing" ? result.events : []);
    if (result.session !== before) persist(result.session);
    // Som: só se as regras aceitaram a jogada (a sessão mudou; recusa devolve a sessão idêntica) e só pelos eventos de
    // quem estava com o aparelho (`holder`); eventos de bots (outro `player`) nunca são gatilho. O fim da partida vem
    // do estado depois da jogada. Quem passa de mão não toca nada aqui: a passagem e o resumo nem têm botão de som.
    if (result.session !== before && before.holder !== null) {
      sound.notify(result.events, before.holder, result.session.game?.phase === "ended");
    }
    return result.events;
  }

  function startNow(seed?: number) {
    const started = startSession(storeRef.current.session, seed);
    if (started.refusal) return;
    markSeen(0);
    commit(started.session, []);
    persist(started.session);
  }

  /** Novo jogo: com configuração, volta a ela (mesmos lugares); sem, recomeça já com os mesmos lugares. */
  function onNewGame() {
    markSeen(0);
    setGameNo((n) => n + 1);
    const setup = backToSetup(storeRef.current.session, nextSeed());
    commit(setup, []);
    setSaveWarning(null);
    if (saves) setSaved(saves.load());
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

  const screen = screenOf(store.session);
  switch (screen.kind) {
    case "setup":
      return (
        <SetupScreen
          seats={screen.seats}
          refusal={screen.refusal}
          save={saved ? offerOf(saved) : undefined}
          onResume={onResume}
          onChange={(seats) => commit(configureSeats(storeRef.current.session, seats), [])}
          onStart={() => startNow()}
        />
      );
    case "pass":
      return <PassScreen to={screen.to} reason={screen.reason} onAccept={() => accept(acceptHandoff(storeRef.current.session))} />;
    case "summary":
      return <SummaryScreen week={screen.week} weeks={screen.weeks} summary={screen.summary} onContinue={() => accept(ackSummary(storeRef.current.session))} />;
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
          onAckSummary={() => onAckSummary(screen.view.lastSummary?.week ?? 0)}
          onNewGame={onNewGame}
          onLocation={setLocation}
          onOutfit={setOutfit}
        />
      );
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
  readonly saveWarning: Exclude<SaveWrite, "saved"> | null;
  readonly onAct: (action: Action) => readonly GameEvent[];
  readonly onAckSummary: () => void;
  readonly onNewGame: () => void;
  readonly onLocation: (location: string) => void;
  readonly onOutfit: (outfit: Outfit) => void;
}

/** A partida de quem está com o aparelho: a vista escolhida, o HUD e os diálogos do fluxo, tudo sobre `view`. */
function Play({ view, humans, events, animate, location, outfit, seenWeek, saveWarning, onAct, onAckSummary, onNewGame, onLocation, onOutfit }: PlayProps) {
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

  const viewName = new URLSearchParams(location).get("view") ?? "cidade";
  const Stage = selectView<StageComponent | null>(`?view=${encodeURIComponent(viewName)}`, stages, null);
  // Na cidade o apartamento simples chama-se “Apartamento” (a regra o chama de “Casa”).
  const labelOf = viewName === "cidade" ? townLabelOf : undefined;
  // Com 2+ humanos o resumo é uma tela própria da sessão (público, antes da passagem): nunca reaparece aqui.
  const summaryDue = humans < 2 && view.phase === "playing" && view.lastSummary !== null && view.lastSummary.week > seenWeek;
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
    if (walkRef.current) {
      setNotice("Aguarde o boneco chegar.");
      return;
    }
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
      const modeFactor = walked.mode ? balance.transport.animation[walked.mode as "bus" | "car"] : 1;
      const durationMs = Math.round(walkDurationFor(viewName, walked.from, walked.to) * (walked.fast ? FAST_WALK_FACTOR : 1) * modeFactor);
      const anim: WalkAnim = {
        id: ++walkId.current,
        from: walked.from,
        to: walked.to,
        startedAt: performance.now(),
        durationMs,
      };
      walkRef.current = anim;
      setWalk(anim);
      clearTimeout(timer.current);
      timer.current = setTimeout(endWalk, durationMs);
    } else if (walked && isTown) {
      setMenuOpen(true);
    }
  }

  function switchView(name: string) {
    const next = `?view=${name}`;
    window.history.replaceState(null, "", next);
    onLocation(next);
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
    // Com 2+ humanos a tela diz de quem é a vez (o nome vem da projeção do próprio jogador).
    playerLabel: humans >= 2 ? view.player.name : undefined,
  };

  // Aviso de salvamento (falha ao gravar ou outra aba mais recente): fora das vistas, só enquanto o jogo está na tela.
  const warning = saveWarning && <p className="save-warning" role="status">{saveWarnings[saveWarning]}</p>;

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


import { useModalFocus } from "../viewkit/modalFocus";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, KeyboardEvent, MouseEvent, ReactNode } from "react";
import { describeEvent } from "../viewkit/describe";
import type { LabelResolver } from "../viewkit/describe";
import { hoursPreview } from "../viewkit/hours";
import { SEMANA_CHEIA } from "../viewkit/time";
import { WeekClock } from "../views/town/WeekClock";
import type { FlowProps, StageProps } from "../viewkit";
import type { Outfit } from "../viewkit/scene";
import { destinationSummary } from "../viewkit/venues";
import { MusicToggle, SoundToggle } from "../viewkit/sound";
import { EndWeekButton, FlowDialogs } from "../views/flow/Flow";
import { NextObjective } from "../views/flow/NextObjective";
import { PlaceMenu, useWarmPlaceArt } from "../views/town/PlaceMenu";
import { PreviewContext, useHoursTarget, usePreviewState, useTouchArm } from "../views/town/preview";
import { TownNotice, useNotice } from "../views/town/Notice";
import { TownHud } from "../views/town/TownHud";
import { HudIcon, HudSprite } from "../views/town/hud/HudIcon";
import { HudDock } from "../views/town/hud/HudDock";
import { FirstWeekGuide } from "../views/town/FirstWeekGuide";
import { HudRivals } from "../views/town/hud/HudRivals";
import "../views/town/menu.css";
import "../views/town/place-stage.css";
import "./prototype.css";
import "../views/town/relief.css";
import "../views/town/hud/hud-novo.css";

export type StageComponent = ComponentType<StageProps>;

export interface PrototypeProps extends StageProps {
  readonly Stage: StageComponent;
  readonly viewName: string;
  readonly notice: string;
  /** Nome do lugar na cena atual (opcional); sem ele vale o rótulo das regras. */
  readonly labelOf?: LabelResolver;
  readonly onSwitchView: (name: string) => void;
  readonly onOutfit: (outfit: Outfit) => void;
  readonly onTestAction: () => void;
  /** Opções de desenvolvimento (vista e roupa do boneco): só existem na tela com `?debug` na URL. */
  readonly debug?: boolean;
  readonly flow: FlowProps;
  /** Cidade: menu do lugar atual (estado de interface; o jogo continua nas regras). */
  readonly menuOpen?: boolean;
  readonly onOpenMenu?: () => void;
  readonly onCloseMenu?: () => void;
  readonly onSkipWalk?: () => void;
  /** Diálogos da partida que não vêm do fluxo (Jogos salvos): ficam dentro da raiz, com os estilos dela. */
  readonly overlay?: ReactNode;
}

/** Telas largas (acima do telefone): todos os botões ficam no canto de cima, à direita; no telefone, Local, Destinos e
 * Placar vão para a barra de baixo e Salvar e Som para o menu ☰ do cartão do jogador. */
const WIDE = "(min-width: 641px)";

function useWide(): boolean {
  const query = useMemo(() => (typeof window.matchMedia === "function" ? window.matchMedia(WIDE) : null), []);
  const [wide, setWide] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [query]);
  return wide;
}

const viewOptions = [
  { name: "cidade", label: "Cidade" },
  { name: "a", label: "A · Aquarela" },
  { name: "c", label: "C · Diorama" },
];

const outfitOptions: { outfit: Outfit; label: string }[] = [
  { outfit: "a", label: "Roupa A" },
  { outfit: "b", label: "Roupa B" },
];

/** HUD em React comum, igual nas vistas A e C. Não guarda estado de jogo. */
export function Prototype({ Stage, viewName, notice, labelOf, onSwitchView, onOutfit, onTestAction, debug = false, flow, menuOpen: placeMenuOpen = false, onOpenMenu, onCloseMenu, onSkipWalk, overlay, ...stage }: PrototypeProps) {
  const { state, events, walk, outfit, dispatch, destinations } = stage;
  useWarmPlaceArt(state, viewName === "cidade" ? walk?.to : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [hudMenuOpen, setHudMenuOpen] = useState(false);
  const hudMenuButton = useRef<HTMLButtonElement>(null);
  // Prévia de horas: o relógio lê o que está sendo visto (mapa, lista de Destinos ou ação do menu).
  const { target: previewTarget, api: previewApi } = usePreviewState();
  const preview = previewTarget && state.canAct && !walk ? hoursPreview(state, previewTarget, labelOf) : null;
  const [listActive, setListActive] = useState<string | null>(null);
  const listArm = useTouchArm();
  const listSeen = listOpen ? (listArm.armed ?? listActive) : null;
  useHoursTarget("list", listSeen ? { kind: "trip", to: listSeen } : null, previewApi);
  useEffect(() => {
    if (listOpen) return;
    setListActive(null);
    listArm.disarm();
  }, [listOpen]);
  const menuButton = useRef<HTMLButtonElement>(null);
  const placeButton = useRef<HTMLButtonElement>(null);
  const listFocus = useModalFocus(listOpen ? "destinos" : null, () => setListOpen(false));
  const wide = useWide();
  const nameOf = (id: string, fallback: string) => labelOf?.(id) ?? fallback;
  const place = destinations.find((destination) => destination.isCurrent)?.place;
  const walking = walk !== null;
  const walkTarget = walk ? nameOf(walk.to, destinations.find((d) => d.place.id === walk.to)?.place.label ?? "…") : undefined;
  // A mensagem é do que este jogador fez ou do que vale para todos (a semana que abriu): com a ordem girando, os bots
  // podem jogar depois da abertura da semana, e o que eles fazem não é dito como se fosse deste jogador.
  const lastEvent = events.filter((event) => event.type !== "TurnStarted" && (!("player" in event) || event.player === state.viewer)).at(-1);
  // A semana encerrou sozinha (semana cheia): o aviso fica por cima do que veio depois (bots, virada).
  const autoEnd = events.find((event) => event.type === "TurnEnded" && event.auto === true && event.player === state.viewer);
  const message = notice || describeEvent(autoEnd ?? lastEvent, state, labelOf);
  const hasList = viewName === "cidade";
  // Depois de uma caminhada o custo aparece no painel; o texto completo fica só para leitores de tela.
  const quiet = !notice && !autoEnd && lastEvent?.type === "Walked";
  // O tempo fica escondido: a caminhada não ganha selo de custo.
  const cost = null;
  // Altura real do HUD da cidade (muda com efeitos, emprego e largura): a faixa do destino e o aviso ficam logo abaixo.
  const townRoot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = townRoot.current;
    const hud = root?.querySelector<HTMLElement>(".town-status");
    if (!root || !hud) return;
    const read = () => root.style.setProperty("--town-hud-bottom", `${Math.round(hud.getBoundingClientRect().bottom - root.getBoundingClientRect().top)}px`);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(hud);
    return () => observer.disconnect();
  }, [viewName]);
  useEffect(() => {
    if (document.activeElement === document.body) {
      townRoot.current?.querySelector<HTMLElement>("[data-game-focus]:not([inert])")?.focus({ preventScroll: true });
    }
  }, []);
  const noticeStamp = useMemo(() => ({ events, notice }), [events, notice]);
  const actionNotice = useNotice(message, noticeStamp, viewName === "cidade" && quiet, message === SEMANA_CHEIA);

  function skipWalkOnClick(event: MouseEvent) {
    if (!walk || !onSkipWalk) return;
    event.preventDefault();
    event.stopPropagation();
    onSkipWalk();
  }

  const skipWalkButton = walk && onSkipWalk && (
    <button className="proto-skip-walk" type="button">Pular caminhada</button>
  );

  const endWeek = () => dispatch({ type: "EndWeek" });
  const calendar = (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <rect x="4" y="5.5" width="16" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M4 10h16M8 3.5v4M16 3.5v4M9 15l2.2 2.2L15.5 13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );

  function closePlaceMenu() {
    onCloseMenu?.();
  }

  // “Ir pra lá” do menu: o mesmo caminho do mapa e da lista de Destinos. Havendo outra forma de ir que cabe e ajuda, o destino
  // fica selecionado e a escolha de viagem (a pé, ônibus, carro, com tempo e tarifa) abre no mapa; senão, vai a pé.
  function travelTo(placeId: string) {
    const destination = destinations.find((candidate) => candidate.place.id === placeId);
    if (destination?.trip?.alternatives && stage.onSelect) {
      stage.onSelect(placeId);
      onCloseMenu?.();
      return;
    }
    dispatch({ type: "Walk", to: placeId });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (menuOpen) {
      setMenuOpen(false);
      menuButton.current?.focus();
    } else if (hudMenuOpen) {
      setHudMenuOpen(false);
      hudMenuButton.current?.focus();
    }
  }

  const navButtons = (
    <>
      <button ref={placeButton} type="button" className="town-icon-button town-place-button" title="Local" aria-label={`Menu de ${place ? nameOf(place.id, place.label) : "local"}`} aria-haspopup="dialog" aria-expanded={placeMenuOpen} disabled={walking} onClick={() => onOpenMenu?.()}>
        <HudIcon name="local" size={22} />
        <span className="hud-label">Local</span>
      </button>
      {hasList && (
        <button data-game-focus type="button" className="town-icon-button" title="Destinos" aria-label="Destinos" aria-expanded={listOpen} aria-controls="proto-destinos" onClick={() => setListOpen((open) => !open)}>
          <HudIcon name="destinos" size={22} />
          <span className="hud-label">Destinos</span>
        </button>
      )}
      <button type="button" className="town-icon-button proto-score-button" title="Placar" aria-label="Placar" aria-haspopup="dialog" aria-expanded={flow.scoreboardOpen} onClick={flow.onToggleScoreboard}>
        <HudIcon name="placar" size={22} />
        <span className="hud-label">Placar</span>
      </button>
    </>
  );
  const lastVenueLine = useRef("");
  const audioButtons = !placeMenuOpen && (
    <>
      <SoundToggle iconOn={<HudIcon name="som" size={22} />} iconOff={<HudIcon name="som-mudo" size={22} />} labelClassName="hud-label" />
      <MusicToggle labelClassName="hud-label" />
    </>
  );
  const extraButtons = (
    <>
      {flow.onOpenSaves && (
        <button type="button" className="town-icon-button proto-saves-button" title="Salvar" aria-label="Jogos salvos" aria-haspopup="dialog" disabled={walking} onClick={() => { flow.onOpenSaves?.(); }}>
          <HudIcon name="salvar" size={22} />
          <span className="hud-label">Salvar</span>
        </button>
      )}
      {audioButtons}
      {debug && (
        <>
          <button ref={menuButton} type="button" className="town-icon-button proto-menu-button" aria-label="Opções da demonstração" aria-expanded={menuOpen} aria-controls="proto-options" onClick={() => setMenuOpen((open) => !open)}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" fill="none" />
              <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="8" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
          <div id="proto-options" className={`proto-options${menuOpen ? " is-open" : ""}`}>
            <div className="proto-group" role="group" aria-label="Vista">
              <span className="proto-group-label" aria-hidden="true">Vista</span>
              {viewOptions.map((option) => (
                <button key={option.name} type="button" aria-pressed={viewName === option.name} onClick={() => onSwitchView(option.name)}>
                  {option.label}
                </button>
              ))}
            </div>
            <div className="proto-group" role="group" aria-label="Roupa do boneco">
              <span className="proto-group-label" aria-hidden="true">Roupa</span>
              {outfitOptions.map((option) => (
                <button key={option.outfit} type="button" aria-pressed={outfit === option.outfit} onClick={() => onOutfit(option.outfit)}>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );

  const sheet = (
    <>
      {hasList && listOpen && (
        <section {...listFocus} id="proto-destinos" className="proto-destinos" role="dialog" aria-modal="true" aria-label="Destinos" tabIndex={-1}>
          <header>
            <h2>Destinos</h2>
            <button type="button" aria-label="Fechar lista de destinos" onClick={() => setListOpen(false)}>
              Fechar
            </button>
          </header>
          <ul>
            {destinations.map((destination) => {
              const summary = destinationSummary(state, destination.place.id);
              const armed = listArm.armed === destination.place.id;
              return (
                <li key={destination.place.id}>
                  <button
                    type="button"
                    data-place={destination.place.id}
                    data-empty={summary.empty ? "true" : undefined}
                    data-armed={armed ? "true" : undefined}
                    disabled={walking}
                    aria-current={destination.isCurrent ? "location" : undefined}
                    onPointerDown={listArm.onPointerDown}
                    onKeyDown={listArm.onKeyDown}
                    onPointerEnter={(event) => event.pointerType === "mouse" && setListActive(destination.place.id)}
                    onPointerLeave={() => setListActive((id) => (id === destination.place.id ? null : id))}
                    onFocus={() => setListActive(destination.place.id)}
                    onBlur={() => setListActive((id) => (id === destination.place.id ? null : id))}
                    onClick={() => {
                      // Toque de dedo: o primeiro só mostra a prévia no relógio, o segundo vai.
                      if (!destination.isCurrent && listArm.tap(destination.place.id)) {
                        setListActive(destination.place.id);
                        return;
                      }
                      // Há outra forma de ir que cabe e ajuda: o destino fica selecionado no mapa e a escolha de viagem
                      // (modo, tempo e tarifa) aparece lá; nada é cobrado até a confirmação explícita.
                      if (destination.trip?.alternatives && stage.onSelect) {
                        stage.onSelect(destination.place.id);
                        setListOpen(false);
                        return;
                      }
                      // O lugar atual abre o menu (o App trata Walk para o mesmo lugar); outro lugar caminha.
                      dispatch({ type: "Walk", to: destination.place.id });
                      setListOpen(false);
                    }}
                  >
                    <span className="proto-destinos-name">
                      <span>{nameOf(destination.place.id, destination.place.label)}</span>
                      <em>{armed ? "Toque de novo" : summary.text}</em>
                    </span>
                    {destination.isCurrent && <small>aqui</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );

  if (viewName === "cidade") {
    return (
      <PreviewContext.Provider value={previewApi}>
      <div ref={townRoot} className="proto" data-view="cidade" onKeyDown={onKeyDown}>
        <HudSprite />
        <TownHud state={state} outfit={outfit} cost={cost} playerName={flow.playerLabel} ownTurn={flow.ownTurn} preview={preview} score={flow.score} trailing={wide ? undefined : (
          <>
          <div className="hud-menu" data-open={hudMenuOpen ? "true" : undefined}>
            <button ref={hudMenuButton} type="button" className="town-icon-button hud-menu-button" aria-label="Menu" title="Menu" aria-expanded={hudMenuOpen} aria-controls="hud-menu-panel" onClick={() => setHudMenuOpen((open) => !open)}>
              <HudIcon name="menu" size={22} />
            </button>
            <div id="hud-menu-panel" className="hud-menu-panel" inert={!hudMenuOpen}>{extraButtons}</div>
          </div>
          </>
        )} />

        {wide && <div className="town-corner">{navButtons}{extraButtons}</div>}

        <HudRivals state={state} />

        {/* Com o menu do lugar aberto, o “Encerrar semana” fica no rodapé do menu (um só por vez na tela). */}
        <HudDock
          state={state}
          preview={preview}
          nav={wide ? undefined : <div className="town-corner">{navButtons}</div>}
          endWeek={placeMenuOpen ? null : <EndWeekButton view={state} className="town-end-week" icon={calendar} disabled={walking} onClick={endWeek} />}
        />
        <FlowDialogs
          idle={state.week === 1 && state.canAct && !state.roleChoice && !placeMenuOpen && !walking && !listOpen && !actionNotice.visible && (
            <FirstWeekGuide onFinish={() => townRoot.current?.querySelector<HTMLElement>("[data-game-focus]")?.focus()} />
          )}
          cards={!flow.ownTurn}
          promotion={flow.promotion}
          view={state}
          dispatch={dispatch}
          summaryDue={flow.summaryDue}
          onAckSummary={flow.onAckSummary}
          onNewGame={flow.onNewGame}
          scoreboardOpen={flow.scoreboardOpen}
          onCloseScoreboard={flow.onCloseScoreboard}
          endWeek={flow.endWeek}
          lastChanceDue={flow.lastChanceDue}
          onAckLastChance={flow.onAckLastChance}
          weekFull={notice === SEMANA_CHEIA || autoEnd !== undefined}
          turns={flow.turns}
          onWatch={flow.onWatch}
          botReplay={flow.botReplay}
          catchUp={flow.catchUp}
          labelOf={labelOf}
          presence={flow.presence}
        />
        <section className="proto-stage" aria-label="Mapa" onClickCapture={skipWalkOnClick}>
          <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
            <Stage {...stage} presence={flow.presence} />
          </Suspense>
          {skipWalkButton}
        </section>
        <TownNotice {...actionNotice} hidden={placeMenuOpen} />
        {/* Jogada sem aviso na tela (a caminhada aparece no relógio): o texto continua para leitores de tela. */}
        {quiet && !placeMenuOpen && <p className="sr-only" role="status">{message}</p>}
        {sheet}
        {placeMenuOpen && state.canAct && <PlaceMenu key={state.placeId} lastLine={lastVenueLine} state={state} events={events} notice={notice} dispatch={dispatch} onClose={closePlaceMenu} destinations={destinations} onTravel={travelTo} preview={preview} endWeek={<EndWeekButton view={state} className="pm-end-week" icon={calendar} onClick={endWeek} />} />}
        {overlay}
      </div>
      </PreviewContext.Provider>
    );
  }

  return (
    <div className="proto" data-view={viewName} onKeyDown={onKeyDown}>
      <header className="proto-hud">
        <h1>Life Rush</h1>
        {flow.ownTurn ? <p className="ts-turn"><strong>Sua vez</strong></p> : flow.playerLabel && <p className="ts-turn">Vez de <strong>{flow.playerLabel}</strong></p>}
        <dl className="proto-stats">
          <div><dt>Semana</dt><dd>{state.week}</dd></div>
          <div className="proto-hours"><dt className="sr-only">Tempo</dt><dd aria-label="Tempo da semana"><WeekClock left={state.hours} player={state.player} /></dd></div>
        </dl>
        <SoundToggle className="proto-sound-hud" />
        <MusicToggle className="proto-sound-hud proto-music-hud" />
        {flow.onOpenSaves && <button type="button" className="proto-saves-button" onClick={flow.onOpenSaves}>Jogos salvos</button>}
        {!debug && <EndWeekButton view={state} className="proto-end-week proto-end-week-solo" disabled={walking} onClick={endWeek} />}
        {debug && (
        <>
        <button
          ref={menuButton}
          type="button"
          className="proto-menu-button"
          aria-label="Opções da demonstração"
          aria-expanded={menuOpen}
          aria-controls="proto-options"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="8" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
        <div id="proto-options" className={`proto-options${menuOpen ? " is-open" : ""}`}>
          <div className="proto-group" role="group" aria-label="Vista">
            <span className="proto-group-label" aria-hidden="true">Vista</span>
            {viewOptions.map((option) => (
              <button key={option.name} type="button" aria-pressed={viewName === option.name} onClick={() => onSwitchView(option.name)}>
                {option.label}
              </button>
            ))}
          </div>
          <div className="proto-group" role="group" aria-label="Semana">
            <span className="proto-group-label" aria-hidden="true">Semana</span>
            <EndWeekButton view={state} className="proto-end-week" disabled={walking} onClick={endWeek} />
          </div>
          <div className="proto-group" role="group" aria-label="Roupa do boneco">
            <span className="proto-group-label" aria-hidden="true">Roupa</span>
            {outfitOptions.map((option) => (
              <button key={option.outfit} type="button" aria-pressed={outfit === option.outfit} onClick={() => onOutfit(option.outfit)}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
        </>
        )}
      </header>

      <section className="proto-stage" aria-label="Mapa" onClickCapture={skipWalkOnClick}>
        <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
          <Stage {...stage} presence={flow.presence} />
        </Suspense>
        {skipWalkButton}
      </section>

      <section className="proto-panel" aria-label="Local atual e ação de teste">
        <div className="proto-where">
          <span className="proto-kicker">{walking ? "Caminhando para" : "Você está em"}</span>
          <h2>{walking ? (walkTarget ?? "…") : place ? nameOf(place.id, place.label) : "—"}</h2>
          <NextObjective view={state} />
        </div>
        <p className={quiet || !actionNotice.visible ? "sr-only" : "proto-feedback"} role="status" aria-atomic="true">{actionNotice.text}</p>
        <div className="proto-actions">
          {hasList && (
            <button
              type="button"
              className="proto-list-button"
              aria-expanded={listOpen}
              aria-controls="proto-destinos"
              onClick={() => setListOpen((open) => !open)}
            >
              Destinos
            </button>
          )}
          <button type="button" className="proto-test-action" disabled={walking} onClick={onTestAction}>
            Ação de teste
          </button>
        </div>
      </section>

      <FlowDialogs
        view={state}
        dispatch={dispatch}
        summaryDue={flow.summaryDue}
        onAckSummary={flow.onAckSummary}
        onNewGame={flow.onNewGame}
        scoreboardOpen={flow.scoreboardOpen}
        onCloseScoreboard={flow.onCloseScoreboard}
        endWeek={flow.endWeek}
        lastChanceDue={flow.lastChanceDue}
        onAckLastChance={flow.onAckLastChance}
        weekFull={notice === SEMANA_CHEIA || autoEnd !== undefined}
        turns={flow.turns}
        onWatch={flow.onWatch}
        catchUp={flow.catchUp}
        labelOf={labelOf}
        presence={flow.presence}
      />
      {overlay}
    </div>
  );
}

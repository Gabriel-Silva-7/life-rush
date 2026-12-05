import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, KeyboardEvent } from "react";
import { describeEvent } from "../viewkit/describe";
import type { LabelResolver } from "../viewkit/describe";
import type { FlowProps, StageProps } from "../viewkit";
import type { Outfit } from "../viewkit/scene";
import { SoundToggle } from "../viewkit/sound";
import { FlowDialogs } from "../views/flow/Flow";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { TownHud } from "../views/town/TownHud";
import "../views/town/menu.css";
import "./prototype.css";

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
  readonly flow: FlowProps;
  /** Cidade: menu do lugar atual (estado de interface; o jogo continua nas regras). */
  readonly menuOpen?: boolean;
  readonly onOpenMenu?: () => void;
  readonly onCloseMenu?: () => void;
}

/** Telas largas (acima do telefone): o botão Som fica no cartão do HUD; no telefone, na barra de botões. */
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
export function Prototype({ Stage, viewName, notice, labelOf, onSwitchView, onOutfit, onTestAction, flow, menuOpen: placeMenuOpen = false, onOpenMenu, onCloseMenu, ...stage }: PrototypeProps) {
  const { state, events, walk, outfit, dispatch, destinations } = stage;
  const [menuOpen, setMenuOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const placeButton = useRef<HTMLButtonElement>(null);
  const wide = useWide();
  const nameOf = (id: string, fallback: string) => labelOf?.(id) ?? fallback;
  const place = destinations.find((destination) => destination.isCurrent)?.place;
  const walking = walk !== null;
  const walkTarget = walk ? nameOf(walk.to, destinations.find((d) => d.place.id === walk.to)?.place.label ?? "…") : undefined;
  const lastEvent = events.at(-1);
  const message = notice || describeEvent(lastEvent, state, labelOf);
  const hasList = viewName === "cidade";
  // Depois de uma caminhada o custo aparece no painel; o texto completo fica só para leitores de tela.
  const quiet = !notice && lastEvent?.type === "Walked";
  const cost = !walking && lastEvent?.type === "Walked" ? lastEvent.hours : null;

  function closePlaceMenu() {
    onCloseMenu?.();
    placeButton.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (placeMenuOpen) {
      closePlaceMenu();
    } else if (listOpen) {
      setListOpen(false);
      listButton.current?.focus();
    } else if (menuOpen) {
      setMenuOpen(false);
      menuButton.current?.focus();
    }
  }

  const sheet = (
    <>
      {hasList && listOpen && (
        <section id="proto-destinos" className="proto-destinos" role="dialog" aria-label="Destinos">
          <header>
            <h2>Destinos</h2>
            <button type="button" aria-label="Fechar lista de destinos" onClick={() => { setListOpen(false); listButton.current?.focus(); }}>
              Fechar
            </button>
          </header>
          <ul>
            {destinations.map((destination) => (
              <li key={destination.place.id}>
                <button
                  type="button"
                  data-place={destination.place.id}
                  disabled={walking}
                  aria-current={destination.isCurrent ? "location" : undefined}
                  onClick={() => {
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
                    if (!destination.isCurrent) listButton.current?.focus();
                  }}
                >
                  <span>{nameOf(destination.place.id, destination.place.label)}</span>
                  <small>{destination.isCurrent ? "aqui" : `${destination.hours} h`}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );

  if (viewName === "cidade") {
    return (
      <div className="proto" data-view="cidade" onKeyDown={onKeyDown}>
        <section className="proto-stage" aria-label="Mapa">
          <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
            <Stage {...stage} />
          </Suspense>
        </section>

        <TownHud state={state} outfit={outfit} cost={cost} playerName={flow.playerLabel} trailing={wide ? <SoundToggle className="town-icon-button town-hud-sound" /> : undefined} />

        <div className="town-corner">
          <button ref={placeButton} type="button" className="town-icon-button town-place-button" aria-label={`Menu de ${place ? nameOf(place.id, place.label) : "local"}`} aria-haspopup="dialog" aria-expanded={placeMenuOpen} disabled={walking} onClick={() => onOpenMenu?.()}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M5 21V4.5A1.5 1.5 0 0 1 6.5 3h11A1.5 1.5 0 0 1 19 4.5V21M3 21h18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="15.5" cy="12.5" r="1.3" fill="currentColor" />
            </svg>
            <span>Local</span>
          </button>
          {hasList && (
            <button ref={listButton} type="button" className="town-icon-button" aria-label="Destinos" aria-expanded={listOpen} aria-controls="proto-destinos" onClick={() => setListOpen((open) => !open)}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
                <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
                <circle cx="12" cy="10" r="2.4" fill="currentColor" />
              </svg>
              <span>Destinos</span>
            </button>
          )}
          <button type="button" className="town-icon-button proto-score-button" aria-label="Placar" aria-haspopup="dialog" aria-expanded={flow.scoreboardOpen} onClick={flow.onToggleScoreboard}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path d="M5 21V12M12 21V4M19 21v-6M3 21h18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Placar</span>
          </button>
          <button type="button" className="town-icon-button proto-end-week" aria-label="Encerrar semana" disabled={walking} onClick={() => dispatch({ type: "EndWeek" })}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <rect x="4" y="5.5" width="16" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <path d="M4 10h16M8 3.5v4M16 3.5v4M9 15l2.2 2.2L15.5 13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Semana</span>
          </button>
          {!wide && <SoundToggle />}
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
        </div>

        {!placeMenuOpen && <p className={quiet || !message ? "sr-only" : "town-toast"} role="status">{message}</p>}
        {sheet}
        {placeMenuOpen && state.canAct && <PlaceMenu state={state} events={events} dispatch={dispatch} onClose={closePlaceMenu} />}
        <FlowDialogs
          view={state}
          dispatch={dispatch}
          summaryDue={flow.summaryDue}
          onAckSummary={flow.onAckSummary}
          onNewGame={flow.onNewGame}
          scoreboardOpen={flow.scoreboardOpen}
          onCloseScoreboard={flow.onCloseScoreboard}
        />
      </div>
    );
  }

  return (
    <div className="proto" data-view={viewName} onKeyDown={onKeyDown}>
      <header className="proto-hud">
        <h1>Life Rush</h1>
        {flow.playerLabel && <p className="ts-turn">Vez de <strong>{flow.playerLabel}</strong></p>}
        <dl className="proto-stats">
          <div><dt>Semana</dt><dd>{state.week}</dd></div>
          <div className="proto-hours"><dt className="sr-only">Horas</dt><dd aria-label="Horas restantes">{state.hours} h</dd></div>
        </dl>
        <SoundToggle className="proto-sound-hud" />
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
            <button type="button" className="proto-end-week" onClick={() => dispatch({ type: "EndWeek" })}>
              Encerrar semana
            </button>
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
      </header>

      <section className="proto-stage" aria-label="Mapa">
        <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
          <Stage {...stage} />
        </Suspense>
      </section>

      <section className="proto-panel" aria-label="Local atual e ação de teste">
        <div className="proto-where">
          <span className="proto-kicker">{walking ? "Caminhando para" : "Você está em"}</span>
          <h2>{walking ? (walkTarget ?? "…") : place ? nameOf(place.id, place.label) : "—"}</h2>
          {cost !== null && (
            <span className="proto-cost" aria-label={`Custo da caminhada: ${cost} horas`}>−{cost} h</span>
          )}
        </div>
        <p className={quiet ? "sr-only" : "proto-feedback"} role="status">{message}</p>
        <div className="proto-actions">
          {hasList && (
            <button
              ref={listButton}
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
      />
    </div>
  );
}

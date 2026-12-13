import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import balance from "../../content/balance.json";
import { assignBots, botStyle, defaultHumanName, defaultWeeks, drawPortraits, durationOptions, isDrawnBotName, nameBots, seatCount } from "../../rules";
import type { GameView, Handoff, SaveInfo, Seats, SeatsRefusal, WeekSummary } from "../../rules";
import { playtimeFor } from "../../viewkit/playtime";
import { Playtime } from "./Playtime";
import { blockedTitle } from "../../viewkit/save";
import { FlowDialogs, Modal, SummaryPanel } from "../flow/Flow";
import { SlotsPanel } from "../save/Saves";
import { Portrait } from "../town/Portrait";
import type { SlotsPanelProps } from "../save/Saves";
import "../../src/prototype.css";
import "../town/menu.css";
import "../flow/flow.css";
import "./hotseat.css";
import "../town/relief.css";

// Telas do hot-seat (vários humanos no mesmo aparelho): configuração, passagem, resumo público e resultado de todos.
// São só apresentação: leem `screenOf(session)` (rules/hotseat.ts), nunca o estado do jogo. A passagem recebe SÓ o nome
// de quem vai jogar: não há por onde vazar dinheiro, atributos, objetivo, evento ou bens.

/** Moldura de tela cheia no mesmo visual do jogo (a mesma paleta e os mesmos botões do `.proto`). */
function Frame({ screen, children }: { screen: string; children: ReactNode }) {
  return (
    <div className="proto hs-screen" data-screen={screen}>
      {children}
    </div>
  );
}

const refusalText: Readonly<Record<SeatsRefusal, string>> = {
  wrong_count: `A partida tem exatamente ${seatCount} lugares.`,
  no_human: "Escolha ao menos 1 humano.",
  empty_name: "Todo lugar precisa de um nome.",
  name_too_long: `O nome pode ter até ${balance.hotSeat.nameMaxLength} letras.`,
  duplicate_name: "Dois lugares têm o mesmo nome: troque um deles.",
  bad_profile: "Perfil de bot inválido.",
};

/**
 * O que a configuração sabe do salvamento (só existe o da partida solo): apenas a semana, nunca nomes, eventos ou
 * objetivos. Ausente (`undefined`) = sem salvamento nesta build (testes, partida solo direta): nada aparece. Um save
 * que não abre traz os motivos já em frases.
 */
export type SetupSave =
  | { readonly kind: "none" | "unavailable" }
  | { readonly kind: "ok"; readonly info: SaveInfo }
  | { readonly kind: "corrupt" | "unsupported" | "not_solo"; readonly reasons: readonly string[] };

const unavailableNote = "Este navegador não deixa guardar a partida: ela vale só enquanto esta aba estiver aberta.";

/** Aviso da configuração com 2+ humanos: só a partida solo (1 humano + 3 bots) é salva. */
export const notSavedHint = "Partidas com mais de um humano não são salvas.";

export interface SetupScreenProps {
  readonly seats: Seats;
  /** Semente da próxima partida: sorteia o nome de um bot novo (trocar um lugar de Humano para Bot). */
  readonly seed?: number;
  readonly refusal: SeatsRefusal | null;
  readonly save?: SetupSave;
  /** Os três espaços de jogos salvos; ausente = sem salvamento nesta build. */
  readonly slots?: SlotsPanelProps;
  readonly weeks?: number;
  readonly onWeeks?: (weeks: number) => void;
  readonly playtime?: { readonly records: readonly number[]; readonly onClear: () => void };
  readonly onChange: (seats: Seats) => void;
  readonly onStart: () => void;
  readonly onResume?: () => void;
  /** Baixa o texto do salvamento automático (quando ele não abre). */
  readonly onDownload?: () => void;
  /** Volta ao menu inicial (só quando a configuração veio de lá). */
  readonly onMenu?: () => void;
}

/** Configuração: cada lugar é Humano ou Bot (com o perfil do lugar) e tem um nome editável; ao menos 1 humano. */
export function SetupScreen({ seats, seed = 0, refusal, save, slots, weeks = defaultWeeks, onWeeks, playtime, onChange, onStart, onResume, onDownload, onMenu }: SetupScreenProps) {
  // O mesmo sorteio da partida que vai começar com esta semente: o retrato visto aqui é o do jogo.
  const seatPortraits = drawPortraits(seed, seats.length);
  const [confirming, setConfirming] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  // Só uma nova partida SOLO grava (e portanto substitui). Substituir uma partida em andamento (ou um save que esta
  // versão não abre, talvez útil em outra) pede confirmação; o hot-seat nunca grava, então nunca pede.
  const humans = seats.filter((seat) => seat.kind === "human").length;
  const blocked = save?.kind === "corrupt" || save?.kind === "unsupported" || save?.kind === "not_solo" ? save : null;
  const replaces = humans === 1 && (blocked !== null || (save?.kind === "ok" && !save.info.ended));
  // Ao abrir: com uma partida em andamento, o foco vai para “Continuar partida” (a ação principal); sem nada a continuar
  // (partida concluída ou salvamento que não abre), vai para começar uma nova partida. O foco não volta a ser tomado
  // depois: editar os lugares não o move. Ao fechar o aviso de substituição, o foco volta ao botão que o abriu.
  const resumable = save?.kind === "ok" && !save.info.ended;
  useEffect(() => {
    if (resumable) resumeButton.current?.focus();
    else if (onMenu || (save && save.kind !== "none")) startButton.current?.focus();
  }, []);
  function submit() {
    if (refusal) return;
    if (replaces) setConfirming(true);
    else onStart();
  }
  function setKind(slot: number, kind: "human" | "bot") {
    const current = seats[slot];
    if (current.kind === kind) return;
    // Nome ainda no padrão do tipo anterior (ou vazio): o humano volta a "Jogador N" e o bot novo recebe um nome
    // sorteado livre; nome digitado fica. Os perfis dos bots seguem a ordem dos bots (`assignBots`): ao trocar um
    // lugar, os outros bots podem mudar de perfil, mas não de nome.
    const wasDefault = current.kind === "human" ? current.name.trim() === "" || current.name === defaultHumanName(slot) : isDrawnBotName(current.name);
    onChange(assignBots(seats.map((seat, index) => (index === slot ? { ...seat, kind, profile: null, name: wasDefault ? "" : seat.name } : seat)), seed));
  }
  function setName(slot: number, event: ChangeEvent<HTMLInputElement>) {
    const edited = seats.map((seat, index) => (index === slot ? { ...seat, name: event.target.value } : seat));
    // Um humano com o nome sorteado de um bot: o bot recebe outro nome. Um bot com o campo vazio fica vazio até começar.
    onChange(seats[slot].kind === "human" ? nameBots(edited, seed, { fillEmpty: false }) : edited);
  }

  return (
    <Frame screen="setup">
      <form
        className="place-menu hs-card"
        aria-labelledby="hs-setup-title"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <header className="pm-head">
          <div className="pm-title">
            <p className="pm-kicker">Life Rush · {weeks} semanas</p>
            <h1 id="hs-setup-title">Quem joga?</h1>
          </div>
          {onMenu && (
            <button type="button" className="pm-back hs-menu-back" onClick={onMenu}>
              Menu
            </button>
          )}
        </header>
        <div className="fl-body hs-form">
          <p className="fl-small hs-intro">
            São {seatCount} lugares, nenhum vago: cada um é de um humano ou de um bot, com ao menos 1 humano. Humanos jogam no mesmo aparelho, na ordem dos lugares, passando o aparelho a cada vez.
          </p>
          {save?.kind === "ok" && (
            <section className="hs-resume" aria-label="Partida salva" data-primary={resumable ? "true" : undefined}>
              <button ref={resumeButton} type="button" className="pm-back hs-resume-button" aria-describedby="hs-resume-info" onClick={onResume}>
                {save.info.ended ? "Ver resultado" : "Continuar partida"}
              </button>
              <p id="hs-resume-info" className="fl-small">
                {save.info.ended ? "Partida concluída" : `Semana ${save.info.week} de ${save.info.weeks}`}
              </p>
            </section>
          )}
          {save?.kind === "unavailable" && <p className="fl-small hs-save-note" role="note">{unavailableNote}</p>}
          {blocked && (
            <section className="hs-blocked" role="note" aria-label="Jogo salvo que não abre" data-kind={blocked.kind}>
              <p className="hs-blocked-title">{blockedTitle[blocked.kind]}</p>
              {blocked.reasons.map((reason) => <p key={reason} className="fl-small">{reason}</p>)}
              <div className="hs-blocked-actions">
                <button type="button" className="pm-back" onClick={onDownload}>Baixar o save (JSON)</button>
                <button type="button" className="pm-back" disabled={refusal !== null} onClick={submit}>Começar nova partida</button>
              </div>
            </section>
          )}
          {slots && <SetupSlots {...slots} />}
          {onWeeks && (
            <div className="hs-duration">
              <label htmlFor="hs-duration">Duração da partida</label>
              <select id="hs-duration" value={weeks} onChange={(event) => onWeeks(Number(event.target.value))}>
                {durationOptions.map((option) => (
                  <option key={option} value={option}>
                    {option} semanas ({option === defaultWeeks ? "padrão" : "experimental"})
                  </option>
                ))}
              </select>
              {weeks > defaultWeeks && <p className="fl-small">Partida experimental. A cada {defaultWeeks} semanas, você recebe um novo objetivo e o aluguel e a comida ficam mais caros.</p>}
            </div>
          )}
          <div className="hs-seats">
            {seats.map((seat, slot) => (
              <fieldset key={slot} className="hs-seat" data-slot={slot} data-kind={seat.kind}>
                <legend><Portrait id={seatPortraits[slot]} className="hs-seat-portrait" />Lugar {slot + 1}</legend>
                <div className="hs-kind" role="radiogroup" aria-label={`Lugar ${slot + 1}: humano ou bot`}>
                  {(["human", "bot"] as const).map((kind) => (
                    <label key={kind} className="hs-radio">
                      <input type="radio" name={`seat-${slot}`} value={kind} checked={seat.kind === kind} onChange={() => setKind(slot, kind)} />
                      <span>{kind === "human" ? "Humano" : "Bot"}</span>
                    </label>
                  ))}
                </div>
                <label className="hs-name">
                  <span className="hs-name-label">Nome do lugar {slot + 1}</span>
                  <input
                    type="text"
                    value={seat.name}
                    maxLength={balance.hotSeat.nameMaxLength}
                    placeholder={seat.kind === "human" ? defaultHumanName(slot) : "Nome do bot"}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setName(slot, event)}
                  />
                </label>
                {seat.kind === "bot" && <p className="fl-small hs-profile">{botStyle(seat.profile)}</p>}
              </fieldset>
            ))}
          </div>
          {weeks > defaultWeeks && humans > 1 && (
            <LongGameWarning weeks={weeks} humans={humans} records={playtime?.records ?? []} />
          )}
          {playtime && <Playtime weeks={weeks} humans={humans} {...playtime} />}
          <p className={`hs-hint${refusal ? " is-error" : ""}`} role="status">
            {refusal ? refusalText[refusal] : humans === 1 ? "1 humano contra 3 bots: a partida solo, sem passar o aparelho." : humans === seats.length ? `${humans} humanos, sem bots: o aparelho passa de um para outro.` : `${humans} humanos e ${seats.length - humans} ${seats.length - humans === 1 ? "bot" : "bots"}: o aparelho passa entre os humanos.`}{save && humans >= 2 && !refusal ? ` ${notSavedHint}` : ""}
          </p>
        </div>
        <footer className="pm-foot hs-foot">
          <button ref={startButton} type="submit" className={`pm-back hs-start${resumable ? " is-secondary" : ""}`} disabled={refusal !== null}>
            Começar a partida
          </button>
        </footer>
      </form>
      {confirming && (
        <Modal
          id="replace"
          kicker="Salvamento deste aparelho"
          title="Substituir a partida salva?"
          focusButton
          onEscape={() => setConfirming(false)}
          footer={
            <>
              <button type="button" className="pm-back" onClick={() => setConfirming(false)}>Cancelar</button>
              <button
                type="button"
                className="pm-back hs-replace"
                onClick={() => {
                  setConfirming(false);
                  onStart();
                }}
              >
                Substituir e começar
              </button>
            </>
          }
        >
          <p>
            {save?.kind === "ok"
              ? `Há uma partida solo em andamento guardada neste aparelho (semana ${save.info.week} de ${save.info.weeks}).`
              : "O jogo salvo guardado neste aparelho não pode ser continuado."}{" "}
            Começar uma nova partida {save?.kind === "ok" ? "a" : "o"} substitui e não dá para desfazer.
            {blocked && " Se quiser guardar uma cópia, cancele e use “Baixar o save (JSON)”."}
          </p>
        </Modal>
      )}
    </Frame>
  );
}

/** Os três espaços na tela inicial: um bloco que abre e fecha (aberto quando já há algum jogo guardado). */
function SetupSlots(props: SlotsPanelProps) {
  const used = props.entries.filter((entry) => entry.kind !== "empty" && entry.kind !== "unavailable").length;
  const [open, setOpen] = useState(used > 0);
  return (
    <details className="hs-slots" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Jogos salvos ({used} de {props.entries.length})</summary>
      <SlotsPanel {...props} />
    </details>
  );
}

const passKicker: Readonly<Record<Handoff["reason"], string>> = {
  start: "Início da partida",
  turn: "Fim da vez",
  week: "Nova semana",
};

interface LongGameWarningProps {
  readonly weeks: number;
  readonly humans: number;
  readonly records: readonly number[];
}

function LongGameWarning({ weeks, humans, records }: LongGameWarningProps) {
  return (
    <p className="hs-long-warning" role="note">
      Joguem as {weeks} semanas no mesmo aparelho. A partida não é salva. Se fecharem ou recarregarem a página, ela será perdida. Tempo estimado de {playtimeFor(weeks, humans, records)}.
    </p>
  );
}

export interface PassScreenProps {
  readonly warning?: LongGameWarningProps;
  readonly to: { readonly index: number; readonly name: string; readonly portraitId?: string };
  readonly reason: Handoff["reason"];
  readonly onAccept: () => void;
}

/**
 * Tela de passagem: diálogo modal que cobre TUDO. É a única coisa na tela: não há mapa, HUD, resumo nem placar atrás
 * (nem no DOM). Mostra só o nome e o retrato de quem recebe o aparelho; “Sou eu” abre a vez dele. O foco inicial vai
 * para o botão; Tab fica preso nele e Esc não fecha.
 */
export function PassScreen({ to, reason, warning, onAccept }: PassScreenProps) {
  return (
    <Frame screen="pass">
      <Modal
        id="pass"
        kicker={passKicker[reason]}
        title={`Passe o aparelho para ${to.name}`}
        focusButton
        footer={<button type="button" className="pm-back hs-accept" onClick={onAccept}>Sou eu</button>}
      >
        <Portrait id={to.portraitId} size="g" className="hs-portrait" />
        {warning && <LongGameWarning {...warning} />}
      </Modal>
    </Frame>
  );
}

export function AdoptionScreen({ notice, onContinue }: { notice: string; onContinue: () => void }) {
  return (
    <Frame screen="adoption">
      <Modal
        id="adoption"
        kicker="Fim da vez"
        title="Adoção concluída"
        focusButton
        footer={<button type="button" className="pm-back" onClick={onContinue}>Continuar</button>}
      >
        <p>{notice}</p>
      </Modal>
    </Frame>
  );
}

export interface SummaryScreenProps {
  readonly week: number;
  readonly weeks: number;
  readonly summary: WeekSummary;
  /** Lugares dos bots (selo "bot" ao lado do nome). */
  readonly bots?: readonly number[];
  readonly onContinue: () => void;
}

/** Resumo público da semana (os números do placar), mostrado a quem está com o aparelho antes da passagem. */
export function SummaryScreen({ week, weeks, summary, bots, onContinue }: SummaryScreenProps) {
  return (
    <Frame screen="summary">
      <Modal
        id="summary"
        kicker={`Semana ${week} de ${weeks}`}
        title={`Resumo da semana ${week}`}
        onEscape={onContinue}
        footer={<button type="button" className="pm-back" onClick={onContinue}>Continuar</button>}
      >
        <p className="fl-small">Resumo público: os mesmos números do placar, para todos que estão jogando.</p>
        <SummaryPanel summary={summary} bots={bots} />
      </Modal>
    </Frame>
  );
}

/** Resultado final de todos (2+ humanos): placar com pontuação e desempate; só diz SE cada um cumpriu o objetivo. */
export function EndScreen({ view, onNewGame }: { view: GameView; onNewGame: () => void }) {
  return (
    <Frame screen="end">
      <FlowDialogs view={view} dispatch={() => undefined} summaryDue={false} onAckSummary={() => undefined} onNewGame={onNewGame} scoreboardOpen={false} onCloseScoreboard={() => undefined} />
    </Frame>
  );
}

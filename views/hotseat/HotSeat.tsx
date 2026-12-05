import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import balance from "../../content/balance.json";
import { assignBots, defaultBotName, defaultHumanName, seatCount } from "../../rules";
import type { GameView, Handoff, SaveInfo, Seats, SeatsRefusal, WeekSummary } from "../../rules";
import { FlowDialogs, Modal, SummaryPanel } from "../flow/Flow";
import "../../src/prototype.css";
import "../town/menu.css";
import "../flow/flow.css";
import "./hotseat.css";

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

const profileLabel = (profile: string | null) => (profile ? `perfil ${profile.replace(/^bot_/, "")}` : "");

/**
 * O que a configuração sabe do salvamento (só existe o da partida solo): apenas a semana, nunca nomes, eventos ou
 * objetivos. Ausente (`undefined`) = sem salvamento nesta build (testes, partida solo direta): nada aparece.
 */
export type SetupSave =
  | { readonly kind: "none" | "unavailable" | "corrupt" | "unsupported" | "not_solo" }
  | { readonly kind: "ok"; readonly info: SaveInfo };

const saveNotes: Readonly<Record<"unavailable" | "corrupt" | "unsupported" | "not_solo", string>> = {
  unavailable: "Este navegador não deixa guardar a partida: ela vale só enquanto esta aba estiver aberta.",
  corrupt: "O salvamento anterior está danificado e não pôde ser lido. Ele só será substituído quando você começar uma nova partida solo.",
  unsupported: "Há um salvamento de outra versão do jogo, que esta versão não consegue abrir. Ele só será substituído se você começar uma nova partida solo.",
  not_solo: "O salvamento anterior é de uma partida com mais de um humano, que não pode ser continuada. Ele só será substituído quando você começar uma nova partida solo.",
};

/** Aviso da configuração com 2+ humanos: só a partida solo (1 humano + 3 bots) é salva. */
export const notSavedHint = "Partidas com mais de um humano não são salvas.";

export interface SetupScreenProps {
  readonly seats: Seats;
  readonly refusal: SeatsRefusal | null;
  readonly save?: SetupSave;
  readonly onChange: (seats: Seats) => void;
  readonly onStart: () => void;
  readonly onResume?: () => void;
}

/** Configuração: cada lugar é Humano ou Bot (com o perfil do lugar) e tem um nome editável; ao menos 1 humano. */
export function SetupScreen({ seats, refusal, save, onChange, onStart, onResume }: SetupScreenProps) {
  const [confirming, setConfirming] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // Só uma nova partida SOLO grava (e portanto substitui). Substituir uma partida em andamento (ou um save que esta
  // versão não abre, talvez útil em outra) pede confirmação; o hot-seat nunca grava, então nunca pede.
  const humans = seats.filter((seat) => seat.kind === "human").length;
  const replaces = humans === 1 && (save?.kind === "unsupported" || (save?.kind === "ok" && !save.info.ended));
  useEffect(() => {
    if (wasConfirming.current && !confirming) startButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  function setKind(slot: number, kind: "human" | "bot") {
    const current = seats[slot];
    if (current.kind === kind) return;
    // Nome ainda no padrão do tipo anterior (ou vazio): passa para o padrão do novo tipo; nome digitado fica. Os perfis
    // dos bots seguem a ordem dos bots (`assignBots`): ao trocar um lugar, os outros bots podem mudar de perfil e de nome-padrão.
    const wasDefault = current.name.trim() === "" || current.name === (current.kind === "human" ? defaultHumanName(slot) : defaultBotName(current.profile));
    onChange(assignBots(seats.map((seat, index) => (index === slot ? { ...seat, kind, profile: null, name: wasDefault ? "" : seat.name } : seat))));
  }
  function setName(slot: number, event: ChangeEvent<HTMLInputElement>) {
    onChange(seats.map((seat, index) => (index === slot ? { ...seat, name: event.target.value } : seat)));
  }

  return (
    <Frame screen="setup">
      <form
        className="place-menu hs-card"
        aria-labelledby="hs-setup-title"
        inert={confirming}
        onSubmit={(event) => {
          event.preventDefault();
          if (refusal) return;
          if (replaces) setConfirming(true);
          else onStart();
        }}
      >
        <header className="pm-head">
          <div className="pm-title">
            <p className="pm-kicker">Life Rush · 12 semanas</p>
            <h1 id="hs-setup-title">Quem joga?</h1>
          </div>
        </header>
        <div className="fl-body hs-form">
          <p className="fl-small hs-intro">
            São {seatCount} lugares, nenhum vago: cada um é de um humano ou de um bot, com ao menos 1 humano. Humanos jogam no mesmo aparelho, na ordem dos lugares, passando o aparelho a cada vez.
          </p>
          {save?.kind === "ok" && (
            <section className="hs-resume" aria-label="Partida salva">
              <button type="button" className="pm-back hs-resume-button" aria-describedby="hs-resume-info" onClick={onResume}>
                {save.info.ended ? "Ver resultado" : "Continuar partida"}
              </button>
              <p id="hs-resume-info" className="fl-small">
                {save.info.ended ? "Partida concluída" : `Semana ${save.info.week} de ${save.info.weeks}`}
              </p>
            </section>
          )}
          {save && save.kind !== "none" && save.kind !== "ok" && <p className="fl-small hs-save-note" role="note">{saveNotes[save.kind]}</p>}
          <div className="hs-seats">
            {seats.map((seat, slot) => (
              <fieldset key={slot} className="hs-seat" data-slot={slot} data-kind={seat.kind}>
                <legend>Lugar {slot + 1}</legend>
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
                    placeholder={seat.kind === "human" ? defaultHumanName(slot) : defaultBotName(seat.profile)}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setName(slot, event)}
                  />
                </label>
                {seat.kind === "bot" && <p className="fl-small hs-profile">Bot com {profileLabel(seat.profile)}</p>}
              </fieldset>
            ))}
          </div>
          <p className={`hs-hint${refusal ? " is-error" : ""}`} role="status">
            {refusal ? refusalText[refusal] : humans === 1 ? "1 humano contra 3 bots: a partida solo, sem passar o aparelho." : humans === seats.length ? `${humans} humanos, sem bots: o aparelho passa de um para outro.` : `${humans} humanos e ${seats.length - humans} ${seats.length - humans === 1 ? "bot" : "bots"}: o aparelho passa entre os humanos.`}{save && humans >= 2 && !refusal ? ` ${notSavedHint}` : ""}
          </p>
        </div>
        <footer className="pm-foot hs-foot">
          <button ref={startButton} type="submit" className="pm-back hs-start" disabled={refusal !== null}>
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
              : "Há um salvamento de outra versão do jogo guardado neste aparelho."}{" "}
            Começar uma nova partida a substitui e não dá para desfazer.
          </p>
        </Modal>
      )}
    </Frame>
  );
}

const passKicker: Readonly<Record<Handoff["reason"], string>> = {
  start: "Início da partida",
  turn: "Fim da vez",
  week: "Nova semana",
};

export interface PassScreenProps {
  readonly to: { readonly index: number; readonly name: string };
  readonly reason: Handoff["reason"];
  readonly onAccept: () => void;
}

/**
 * Tela de passagem: diálogo modal que cobre TUDO. É a única coisa na tela: não há mapa, HUD, resumo nem placar atrás
 * (nem no DOM). O foco inicial vai para o botão; Tab fica preso nele e Esc não fecha.
 */
export function PassScreen({ to, reason, onAccept }: PassScreenProps) {
  return (
    <Frame screen="pass">
      <Modal
        id="pass"
        kicker={passKicker[reason]}
        title={`Passe o aparelho para ${to.name}`}
        focusButton
        footer={<button type="button" className="pm-back hs-accept" onClick={onAccept}>{`Sou ${to.name}, começar`}</button>}
      >
        <svg className="hs-hand" viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" focusable="false">
          <path d="M6 20h46M38 8l14 12-14 12" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Modal>
    </Frame>
  );
}

export interface SummaryScreenProps {
  readonly week: number;
  readonly weeks: number;
  readonly summary: WeekSummary;
  readonly onContinue: () => void;
}

/** Resumo público da semana (os números do placar), mostrado a quem está com o aparelho antes da passagem. */
export function SummaryScreen({ week, weeks, summary, onContinue }: SummaryScreenProps) {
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
        <SummaryPanel summary={summary} />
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

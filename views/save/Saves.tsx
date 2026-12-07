import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { slotNameMaxLength } from "../../rules";
import { blockedReasons, blockedTitle } from "../../viewkit/save";
import type { SlotEntry } from "../../viewkit/save";
import { Modal } from "../flow/Flow";
import "../town/menu.css";
import "../flow/flow.css";
import "./save.css";

// Jogos salvos à mão: três espaços, cada um com nome, semana e jogadores. Salvar, carregar e apagar; sobrescrever e
// apagar pedem confirmação (e carregar também, quando há uma partida em andamento a substituir). São só apresentação:
// recebem os espaços já lidos e devolvem o que o jogador pediu; quem grava e lê é o App, pelo `viewkit/save`.

export interface SlotsPanelProps {
  readonly entries: readonly SlotEntry[];
  /** Dá para salvar a partida atual (só durante uma partida solo). */
  readonly canSave: boolean;
  /** Carregar um espaço troca uma partida em andamento: pede confirmação. */
  readonly loadReplaces: boolean;
  /** Resultado da última ação (anunciado a leitores de tela). */
  readonly notice: string;
  readonly onSave: (slot: number, name: string) => void;
  readonly onLoad: (slot: number) => void;
  readonly onDelete: (slot: number) => void;
  readonly onDownload: (slot: number) => void;
}

type Pending = { readonly kind: "overwrite" | "delete" | "load"; readonly slot: number };

const confirmText: Readonly<Record<Pending["kind"], { readonly question: (slot: number) => string; readonly note: string; readonly action: string }>> = {
  overwrite: { question: (slot) => `Sobrescrever o espaço ${slot}?`, note: "O jogo que está lá será perdido e não dá para desfazer.", action: "Sobrescrever" },
  delete: { question: (slot) => `Apagar o espaço ${slot}?`, note: "O jogo salvo será apagado e não dá para desfazer.", action: "Apagar" },
  load: { question: (slot) => `Carregar o espaço ${slot}?`, note: "Carregar este espaço substitui o salvamento automático neste aparelho.", action: "Carregar" },
};

/** A lista dos espaços. O mesmo bloco serve ao menu da partida e à tela inicial. */
export function SlotsPanel({ entries, canSave, loadReplaces, notice, onSave, onLoad, onDelete, onDownload }: SlotsPanelProps) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<string | null>(null);

  useEffect(() => {
    if (pending) cancel.current?.focus();
  }, [pending]);

  function ask(next: Pending, trigger: string) {
    returnTo.current = trigger;
    setPending(next);
  }

  function close() {
    const target = returnTo.current;
    setPending(null);
    // O foco volta ao botão que abriu a pergunta (ele existe de novo depois da renderização).
    window.setTimeout(() => list.current?.querySelector<HTMLElement>(`[data-trigger-id="${target}"]`)?.focus(), 0);
  }

  function confirm(current: Pending) {
    setPending(null);
    if (current.kind === "overwrite") onSave(current.slot, name);
    else if (current.kind === "delete") onDelete(current.slot);
    else onLoad(current.slot);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && pending) {
      event.stopPropagation();
      close();
    }
  }

  return (
    <div className="sv-panel" onKeyDown={onKeyDown}>
      {canSave && (
        <label className="sv-name">
          <span>Nome do jogo (opcional)</span>
          <input type="text" value={name} maxLength={slotNameMaxLength} autoComplete="off" spellCheck={false} placeholder="Ex.: Antes do aluguel" onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      <ul ref={list} className="sv-list" aria-label="Espaços de jogos salvos">
        {entries.map((entry) => {
          const confirming = pending?.slot === entry.slot ? pending : null;
          const used = entry.kind === "ok" || entry.kind === "corrupt" || entry.kind === "unsupported" || entry.kind === "not_solo";
          return (
            <li key={entry.slot} className="sv-slot" data-slot={entry.slot} data-kind={entry.kind}>
              <div className="sv-info">
                <span className="sv-number">Espaço {entry.slot}</span>
                {entry.kind === "empty" && <strong className="sv-title">Vazio</strong>}
                {entry.kind === "unavailable" && <strong className="sv-title">Indisponível neste navegador</strong>}
                {entry.kind === "ok" && (
                  <>
                    <strong className="sv-title">{entry.info.name ?? "Sem nome"}</strong>
                    <span className="fl-small">{entry.info.ended ? "Partida concluída" : `Semana ${entry.info.week} de ${entry.info.weeks}`}</span>
                    <span className="fl-small">Jogadores: {entry.info.players.join(", ")}</span>
                  </>
                )}
                {(entry.kind === "corrupt" || entry.kind === "unsupported" || entry.kind === "not_solo") && (
                  <>
                    <strong className="sv-title">{blockedTitle[entry.kind]}</strong>
                    {blockedReasons(entry.refusal, entry.problems).map((reason) => <span key={reason} className="fl-small">{reason}</span>)}
                  </>
                )}
              </div>
              <div className="sv-actions">
                {canSave && entry.kind !== "unavailable" && (
                  <button type="button" className="pm-back sv-button" aria-label={`Salvar no espaço ${entry.slot}`} onClick={() => (used ? ask({ kind: "overwrite", slot: entry.slot }, `save-${entry.slot}`) : onSave(entry.slot, name))} data-trigger-id={`save-${entry.slot}`}>
                    Salvar aqui
                  </button>
                )}
                {entry.kind === "ok" && (
                  <button type="button" className="pm-back sv-button" aria-label={`Carregar o espaço ${entry.slot}`} data-trigger-id={`load-${entry.slot}`} onClick={() => (loadReplaces ? ask({ kind: "load", slot: entry.slot }, `load-${entry.slot}`) : onLoad(entry.slot))}>
                    Carregar
                  </button>
                )}
                {(entry.kind === "corrupt" || entry.kind === "unsupported" || entry.kind === "not_solo") && (
                  <button type="button" className="pm-back sv-button" aria-label={`Baixar o espaço ${entry.slot} (JSON)`} onClick={() => onDownload(entry.slot)}>
                    Baixar (JSON)
                  </button>
                )}
                {used && (
                  <button type="button" className="pm-back sv-button sv-danger" aria-label={`Apagar o espaço ${entry.slot}`} data-trigger-id={`delete-${entry.slot}`} onClick={() => ask({ kind: "delete", slot: entry.slot }, `delete-${entry.slot}`)}>
                    Apagar
                  </button>
                )}
              </div>
              {confirming && (
                <div className="sv-confirm" role="group" aria-label={confirmText[confirming.kind].question(entry.slot)}>
                  <p><strong>{confirmText[confirming.kind].question(entry.slot)}</strong> {confirmText[confirming.kind].note}</p>
                  <div className="sv-actions">
                    <button ref={cancel} type="button" className="pm-back sv-button" onClick={close}>Cancelar</button>
                    <button type="button" className="pm-back sv-button sv-danger" onClick={() => confirm(confirming)}>{confirmText[confirming.kind].action}</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="fl-small sv-notice" role="status">{notice}</p>
    </div>
  );
}

export interface SlotsDialogProps extends SlotsPanelProps {
  readonly week: number;
  readonly weeks: number;
  readonly onClose: () => void;
}

/** O menu de jogos salvos durante a partida: o painel dentro de um diálogo. Esc e “Voltar ao jogo” fecham. */
export function SlotsDialog({ week, weeks, onClose, ...panel }: SlotsDialogProps) {
  return (
    <Modal
      id="slots"
      kicker={`Semana ${week} de ${weeks}`}
      title="Jogos salvos"
      onEscape={onClose}
      footer={<button type="button" className="pm-back" onClick={onClose}>Voltar ao jogo</button>}
    >
      <p className="fl-small">O jogo é salvo sozinho a cada ação e a cada turno. Os três espaços guardam cópias que você escolhe, para voltar depois.</p>
      <SlotsPanel {...panel} />
    </Modal>
  );
}

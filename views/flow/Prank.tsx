import { fineDef, finePreview, prankById } from "../../rules";
import type { Action, GameView } from "../../rules";
import { noticeCard, prankCard } from "../../viewkit/sabotage";
import { townLabelOf } from "../../viewkit/town";
import "./role.css";

// Pegadinhas: a carta de começo de turno (quem mandou, o efeito e o que tirou; a Multa-surpresa pede a decisão) e o
// cartão do seguro no placar. Só apresentação: os números vêm das regras e os textos de content/sabotage.json.

const placeName = (id: string) => townLabelOf(id) ?? id;

/** Há carta de pegadinha para o jogador ver agora (é a vez dele e a tela não é dividida). */
export function prankDue(view: GameView): boolean {
  if (view.shared || view.phase !== "playing" || view.turn !== view.viewer || view.pendingEvent) return false;
  return view.player.prank.fineDue || view.player.prank.notices.length > 0;
}

/** As cartas de pegadinha do começo do turno, com a decisão da multa quando houver. */
export function PrankNoticePanel({ view }: { view: GameView }) {
  const nameOf = (index: number) => view.players[index]?.name ?? `Jogador ${index + 1}`;
  return (
    <>
      {view.player.prank.notices.map((notice) => {
        const card = noticeCard(notice, nameOf, placeName);
        return (
          <section key={`${notice.hit.week}:${notice.hit.from}:${notice.hit.effect}`} className="rl-card pk-card" data-prank-notice={notice.hit.effect} data-blocked={notice.hit.blocked ? "true" : undefined} role="note" aria-label={card.title}>
            <p className="fl-kicker">{notice.hit.blocked ? "Seguro de pegadinha" : `Pegadinha: ${prankById(notice.hit.effect)?.label ?? notice.hit.effect}`}</p>
            <h4 className="rl-name">{card.title} <span aria-hidden="true">{notice.hit.blocked ? "🛡️" : prankById(notice.hit.effect)?.emoji}</span></h4>
            <p>{card.body}</p>
            {card.lines.map((line) => <p key={line} className="rl-tip">{line}</p>)}
          </section>
        );
      })}
    </>
  );
}

/** Rodapé da carta: pagar ou contestar a multa, ou só “Entendi”. */
/** De onde sai o pagamento da multa, pela prévia das regras: só aparece quando não sai tudo da mão. */
function payParts(view: GameView): string {
  const pay = finePreview(view.player, true);
  const parts = [pay.bank > 0 ? `$${pay.bank} do banco` : "", pay.debt > 0 ? `$${pay.debt} vira dívida` : ""].filter(Boolean);
  return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
}

export function PrankNoticeActions({ view, dispatch }: { view: GameView; dispatch: (action: Action) => void }) {
  const fine = fineDef(view.player);
  if (fine) {
    return (
      <>
        <button type="button" className="pm-back" data-fine="pay" onClick={() => dispatch({ type: "ResolveFine", pay: true, by: view.viewer })}>Pagar ${fine.amount}{payParts(view)}</button>
        <button type="button" className="fl-leave" data-fine="contest" onClick={() => dispatch({ type: "ResolveFine", pay: false, by: view.viewer })}>Contestar (−{finePreview(view.player, false).hours} h)</button>
      </>
    );
  }
  return <button type="button" className="pm-back" onClick={() => dispatch({ type: "DismissPranks", by: view.viewer })}>Entendi</button>;
}

/** Cartão de pegadinhas no placar: seguro, efeito da semana e o que mandou e recebeu. */
export function PrankCard({ view }: { view: GameView }) {
  const card = prankCard(view, placeName);
  return (
    <section className="rl-card pk-card" data-insured={card.insured ? "true" : "false"} aria-label={`${card.title}: ${card.insured ? "seguro ativo" : "sem seguro"}`}>
      <p className="fl-kicker">Pegadinhas</p>
      <header className="rl-head">
        <h4 className="rl-name">{card.title}</h4>
        <span className="pt-mood">{card.insured ? "🛡️ seguro ativo" : "sem seguro"}</span>
      </header>
      {card.lines.map((line) => <p key={line}>{line}</p>)}
    </section>
  );
}

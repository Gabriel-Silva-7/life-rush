import type { GameView, LastChance } from "../../rules";
import { chanceLines, finalWeekBanner, lastChanceNote, moveText, movesNote, orderNote, orderText, scoreText, standingText } from "../../viewkit/lastChance";
import { BotTag } from "./BotTag";
import "./lastweek.css";

// Última semana: o aviso de abertura e a tela "Última chance". Só apresentação: os números vêm de `GameView.lastChance`
// (placar provisório e o que cada categoria ainda rende, calculados pelas regras).

/** Faixa "ÚLTIMA SEMANA!" com entrada animada (sem animação com movimento reduzido). */
export function FinalWeekBanner({ week, weeks }: { week: number; weeks: number }) {
  return (
    <div className="lw-banner" data-final-week={week} role="status">
      <p className="lw-banner-text">{finalWeekBanner}</p>
      <p className="lw-banner-sub">Semana {week} de {weeks}: o que você fizer agora decide a partida.</p>
    </div>
  );
}

/** Placar provisório, ordem da semana e o que ainda vale ponto para quem vê. */
export function LastChancePanel({ view, chance }: { view: GameView; chance: LastChance }) {
  const nameOf = (player: number) => view.players[player]?.name ?? "";
  const me = !view.shared ? view.viewer : null;
  const lines = me === null ? [] : chanceLines(chance.room, chance.objective);
  return (
    <div className="lw-panel" data-last-chance={chance.week}>
      <section className="lw-block" aria-labelledby="lw-standings-title">
        <h4 id="lw-standings-title">Placar agora</h4>
        <ol className="lw-standings">
          {chance.standings.map((row) => (
            <li key={row.player} data-player={row.player} data-rank={row.rank} aria-current={row.player === me ? "true" : undefined}>
              <span className="lw-rank">{row.rank}º</span>
              <span className="lw-name">{row.name}{view.players[row.player]?.kind === "bot" && <BotTag />}{row.player === me && <small> (você)</small>}</span>
              <strong className="lw-score" aria-label={standingText(row)}>{scoreText(row.score)}</strong>
            </li>
          ))}
        </ol>
        <p className="lw-note">{lastChanceNote}</p>
      </section>
      {lines.length > 0 && (
        <section className="lw-block" aria-labelledby="lw-room-title">
          <h4 id="lw-room-title">O que ainda vale ponto</h4>
          <ul className="lw-room">
            {lines.map((line) => (
              <li key={line.id} data-category={line.id}>
                <span className="lw-cat">{line.name}</span>
                <span className="lw-now">{line.now}</span>
                {line.hint && <span className="lw-hint">{line.hint}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {me !== null && chance.moves.length > 0 && (
        <section className="lw-block" aria-labelledby="lw-moves-title">
          <h4 id="lw-moves-title">Jogadas que mais rendem agora</h4>
          <ol className="lw-moves">
            {chance.moves.map((move) => (
              <li key={`${move.placeId}:${move.actionId}:${move.jobId ?? ""}`} data-action={move.actionId}>{moveText(move)}</li>
            ))}
          </ol>
          <p className="lw-note">{movesNote}</p>
        </section>
      )}
      <section className="lw-block" aria-labelledby="lw-order-title">
        <h4 id="lw-order-title">Ordem desta semana</h4>
        <p className="lw-order" data-order={chance.order.join(",")}>{orderText(chance.order, nameOf)}</p>
        <p className="lw-note">{orderNote}</p>
      </section>
    </div>
  );
}

import type { Action, GameView, RoleId } from "../../rules";
import { noRoleText, roleCard } from "../../viewkit/roles";
import type { RoleCardText } from "../../viewkit/roles";
import "./role.css";

// Papéis: o cartão (nome, estrelas, o que dá ponto, teto, dica e progresso), a escolha do começo da partida e o cartão
// do próprio papel no placar. Só apresentação: os números vêm das regras e os textos de content/roles.json.

function RoleCardBody({ card, showProgress }: { card: RoleCardText; showProgress: boolean }) {
  return (
    <>
      <header className="rl-head">
        <h4 className="rl-name">{card.label}</h4>
        <span className="rl-stars" role="img" aria-label={card.starsLabel}>{card.stars}</span>
      </header>
      <p className="rl-how">{card.how} <span className="rl-max">{card.max}</span></p>
      {card.rule && <p className="rl-rule"><strong>Regra própria:</strong> {card.rule}</p>}
      <p className="rl-tip"><strong>Dica:</strong> {card.tip}</p>
      {showProgress && (
        <div className="rl-progress" data-points={card.points}>
          <p>{card.progress}</p>
          <span className="rl-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round((card.points / card.maxPoints) * 100))}%` }} /></span>
          {card.details.length > 0 && (
            <ul className="rl-details">
              {card.details.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** Cartão do papel do jogador, com o progresso atual. */
export function RoleCard({ view }: { view: GameView }) {
  const id = view.player.role.id;
  if (id === null) {
    if (view.player.role.offer.length === 0) return <p className="rl-card is-empty" data-role="none">{noRoleText}</p>;
    return <p className="rl-card is-empty" data-role="pending">Você ainda vai escolher seu papel.</p>;
  }
  return (
    <section className="rl-card" data-role={id} aria-label={`Seu papel: ${roleCard(id, view.player).label}`}>
      <p className="fl-kicker">Seu papel</p>
      <RoleCardBody card={roleCard(id, view.player)} showProgress />
    </section>
  );
}

/** Escolha do papel: os papéis oferecidos lado a lado, cada um com o botão de escolher. */
export function RoleChoicePanel({ view, offer, dispatch }: { view: GameView; offer: readonly RoleId[]; dispatch: (action: Action) => void }) {
  return (
    <div className="rl-choice">
      <p>Escolha 1 dos papéis abaixo. Ele vale até 40 pontos e fica com você a partida toda. Papel não muda as regras: só dá pontos pelo que você fizer.</p>
      <ul className="rl-options" aria-label="Papéis oferecidos">
        {offer.map((id) => {
          const card = roleCard(id, view.player);
          return (
            <li key={id} className="rl-card rl-option" data-role={id}>
              <RoleCardBody card={card} showProgress={false} />
              <button type="button" className="rl-pick" onClick={() => dispatch({ type: "ChooseRole", roleId: id, by: view.viewer })}>
                Escolher {card.label}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="fl-small">O nome do papel e os pontos dele aparecem no placar para todos depois da escolha.</p>
    </div>
  );
}

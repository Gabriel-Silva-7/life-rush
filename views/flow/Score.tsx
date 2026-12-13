import { useId, useState } from "react";
import type { ReactNode } from "react";
import { defaultWeeks, possibleScoreOf, scoreCategoriesFor } from "../../rules";
import type { GameView, PublicPlayer, RoleId, ScoreBreakdown, ScoreCategory } from "../../rules";
import { moodHearts, petBadgeLabel } from "../../viewkit/pets";
import { PetIcon } from "../town/PetArt";
import { roleLabel } from "../../viewkit/roles";
import { BotTag } from "./BotTag";

// Pontuação transparente: o quadro por categoria (valor, teto e barra) e a tela "Como se ganha". Só apresentação:
// os números vêm das regras e os textos de content/scoring.json.

const minus = (points: number) => (points < 0 ? `−${-points}` : `${points}`);

function soonText(category: ScoreCategory): string {
  return category.active ? `+${category.soon} em breve` : "em breve";
}

/** Uma linha do quadro: nome, pontos de teto e a barra da fração conquistada. */
function CategoryRow({ category, points, role = null, pet = null, petsGone = 0 }: { category: ScoreCategory; points: number; role?: RoleId | null; pet?: PublicPlayer["pet"]; petsGone?: number }) {
  if (!category.active) {
    return (
      <li className="sc-row is-soon" data-category={category.id}>
        <span className="sc-label">{category.label}</span>
        <span className="sc-value">{soonText(category)}</span>
      </li>
    );
  }
  const fill = category.max === 0 ? 0 : Math.min(100, Math.round((Math.abs(points) / category.max) * 100));
  const value = category.penalty ? `${minus(points)} de −${category.max}` : `${points} de ${category.max}`;
  return (
    <li className={`sc-row${category.penalty ? " is-penalty" : ""}`} data-category={category.id} data-points={points}>
      <span className="sc-label">
        {category.label}
        {category.id === "role" && role && <small className="sc-role" data-role={role}>: {roleLabel(role)}</small>}
        {category.id === "pet" && pet && <small className="sc-role" data-pet={pet.id} data-mood={pet.mood} aria-label={petBadgeLabel(pet)}>: <PetIcon id={pet.id} size={18} /> {moodHearts(pet.mood)}</small>}
        {category.id === "pet" && !pet && petsGone > 0 && <small className="sc-role" data-pet="gone">: foi morar com a vizinha</small>}
      </span>
      <span className="sc-value">
        {value}
        {category.soon > 0 && <small className="sc-soon"> · {soonText(category)}</small>}
      </span>
      <span className="sc-bar" aria-hidden="true"><span style={{ width: `${fill}%` }} /></span>
    </li>
  );
}

/** Quadro por categoria de um jogador: todas as categorias, inclusive as que valem 0 e as que ainda virão. */
export function CategoryBoard({ name, bot = false, score, breakdown, current = false, role = null, pet = null, petsGone = 0, weeks = defaultWeeks }: { name: string; weeks?: number; bot?: boolean; score: number; breakdown: ScoreBreakdown; current?: boolean; role?: RoleId | null; pet?: PublicPlayer["pet"]; petsGone?: number }) {
  const titleId = useId();
  const scoreCategories = scoreCategoriesFor(weeks);
  return (
    <section className="sc-board" aria-labelledby={titleId} data-current={current || undefined}>
      <header className="sc-head">
        <h4 id={titleId}>{name}{bot && <BotTag />}</h4>
        <p className="sc-total"><strong>{minus(score)}</strong> de {possibleScoreOf(scoreCategories)} pontos</p>
      </header>
      <ul className="sc-list">
        {scoreCategories.map((category) => <CategoryRow key={category.id} category={category} points={breakdown[category.id]} role={role} pet={pet} petsGone={petsGone} />)}
      </ul>
    </section>
  );
}

/** Os quadros de todos os jogadores, do mais pontuado ao menos (no fim, na ordem da classificação). */
export function CategoryBoards({ view }: { view: GameView }) {
  const order = view.result ? view.result.ranking.map((row) => row.player) : [...view.players].sort((a, b) => b.score - a.score || a.index - b.index).map((player) => player.index);
  return (
    <div className="sc-boards">
      {order.map((index) => {
        const player = view.players[index];
        const mine = !view.shared && index === view.viewer;
        return <CategoryBoard key={index} name={`${player.name}${mine ? " (você)" : ""}`} bot={player.kind === "bot"} score={player.score} breakdown={player.breakdown} current={mine} role={player.role} pet={player.pet} petsGone={player.petsGone} weeks={view.weeks} />;
      })}
    </div>
  );
}

export function FinalTieBreakNote({ weeks = defaultWeeks }: { weeks?: number }) {
  const objective = weeks > defaultWeeks ? "mais objetivos cumpridos" : "objetivo cumprido";
  return <p className="fl-small">No resultado final, o desempate segue esta ordem: {objective}, mais dinheiro, mais Saúde e menor número de lugar.</p>;
}

/** Tela "Como se ganha": o texto de cada categoria e o teto da partida. */
export function HowToScore({ weeks = defaultWeeks }: { weeks?: number }) {
  const scoreCategories = scoreCategoriesFor(weeks);
  return (
    <section className="sc-how" aria-labelledby="sc-how-title">
      <h4 id="sc-how-title">Como se ganha</h4>
      <p className="fl-small">Teto da partida: {possibleScoreOf(scoreCategories)} pontos, somando os máximos das categorias que já valem pontos, antes da penalidade de Estresse. Todo ponto é inteiro e arredondado para baixo.</p>
      <dl className="sc-how-list">
        {scoreCategories.map((category) => (
          <div key={category.id} className={`sc-how-item${category.active ? "" : " is-soon"}`} data-category={category.id}>
            <dt>
              {category.label}
              <span className="sc-how-max">{!category.active ? "em breve" : category.penalty ? `até −${category.max}` : `até ${category.max}`}</span>
            </dt>
            <dd>{category.how}</dd>
          </div>
        ))}
      </dl>
      <FinalTieBreakNote weeks={weeks} />
    </section>
  );
}

/** Placar com a troca para "Como se ganha" no mesmo diálogo. `children` vem antes dos quadros (tabela, classificação). */
export function ScorePanel({ view, children }: { view: GameView; children?: ReactNode }) {
  const [how, setHow] = useState(false);
  return (
    <div className="sc-panel">
      <button type="button" className="sc-toggle" aria-pressed={how} onClick={() => setHow((open) => !open)}>
        {how ? "Voltar aos pontos" : "Como se ganha"}
      </button>
      {how ? (
        <HowToScore weeks={view.weeks} />
      ) : (
        <>
          {children}
          <CategoryBoards view={view} />
        </>
      )}
    </div>
  );
}

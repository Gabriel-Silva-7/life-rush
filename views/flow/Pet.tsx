import { petById } from "../../rules";
import type { GameView, PetWeekReport } from "../../rules";
import { petCard, petLeftCard } from "../../viewkit/pets";
import { PetIcon } from "../town/PetArt";
import "./role.css";

// Pets: o cartão do pet do jogador no placar e a carta da vizinha no resumo da semana. Só apresentação: os números vêm
// das regras e os textos de content/pets.json.

/** Cartão do pet do jogador: tipo, humor, cuidado da semana, perk e pontos. */
export function PetCard({ view }: { view: GameView }) {
  const card = petCard(view.player, view.week);
  const title = card.id ? petById(card.id)?.label ?? card.title : card.title;
  return (
    <section className={`rl-card pt-card${card.id ? "" : " is-empty"}`} data-pet={card.id ?? "none"} aria-label={`Seu pet: ${title}`}>
      <p className="fl-kicker">Seu pet</p>
      <header className="rl-head">
        <h4 className="rl-name">{card.id && <PetIcon id={card.id} size={40} />}{title}</h4>
        {card.mood && <span className="pt-mood">{card.mood}</span>}
      </header>
      {card.lines.map((line) => <p key={line}>{line}</p>)}
      <span className="rl-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round((card.points / card.maxPoints) * 100))}%` }} /></span>
    </section>
  );
}

/** A carta leve de quando o pet vai morar com a vizinha. */
export function PetLeftCard({ report }: { report: PetWeekReport }) {
  const card = petLeftCard(report);
  return (
    <section className="rl-card pt-left" data-pet-left={report.id} role="note" aria-label={card.title}>
      <p className="fl-kicker">Carta da vizinha</p>
      <h4 className="rl-name">{card.title} <span aria-hidden="true">🏡💌</span></h4>
      <p>{card.body}</p>
      <p className="rl-tip">{card.after}</p>
    </section>
  );
}

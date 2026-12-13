import balance from "../../content/balance.json";
import type { GameView } from "../../rules";
import { money, nextObjective, objectiveProgress } from "../../viewkit/flow";
import "./week-card.css";

export function NextObjective({ view }: { view: GameView }) {
  if (view.shared || view.phase !== "playing" || view.turn !== view.viewer) return null;
  const goal = view.week >= balance.objectives.revealWeek ? objectiveProgress(view) : null;
  return (
    <div className="next-objective">
      <span aria-hidden="true">◆</span>
      <strong>Próximo objetivo</strong>
      <span>{nextObjective(view)}</span>
      {goal && (
        <label className="objective-progress">
          <span>{goal.label}</span>
          <progress
            aria-label={`Progresso do objetivo secreto: ${goal.label}`}
            aria-valuetext={`${money(goal.attribute, goal.current)} de ${money(goal.attribute, goal.threshold)}`}
            value={Math.max(0, Math.min(goal.current, goal.threshold))}
            max={goal.threshold}
          />
        </label>
      )}
    </div>
  );
}

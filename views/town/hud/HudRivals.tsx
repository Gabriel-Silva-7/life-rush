import { useId, useState } from "react";
import type { CSSProperties } from "react";
import type { GameView } from "../../../rules";
import { rivalsOf } from "../../../viewkit/hudCorners";
import { shirtOf } from "../../../viewkit/replay";
import { hudStatLabels } from "../../../viewkit/hud";
import { PlayerPortrait } from "../PlayerPortrait";
import { HudIcon } from "./HudIcon";

// Rivais (canto de baixo, à esquerda): um retrato pequeno por jogador, com o selo de posição e, nos bots, o selo de
// robô. Passar o mouse, focar ou tocar mostra a ficha de leitura do rival, só com o que o placar já é público.

export function HudRivals({ state }: { state: GameView }) {
  const rivals = rivalsOf(state);
  const [open, setOpen] = useState<number | null>(null);
  const base = useId();
  if (rivals.length === 0) return null;
  return (
    <ul className="hud-rivals" aria-label="Rivais">
      {rivals.map((r) => {
        const tip = `${base}-${r.index}`;
        return (
          <li key={r.index} className="hud-rival" data-player={r.index} data-bot={r.bot ? "true" : undefined} data-open={open === r.index ? "true" : undefined} style={{ "--player-color": r.color } as CSSProperties}>
            <button
              type="button"
              className="hud-rival-button"
              aria-label={`${r.name}${r.bot ? ", bot" : ""}: ${r.rank}º lugar, ${r.score} pontos`}
              aria-describedby={tip}
              aria-expanded={open === r.index}
              onClick={() => setOpen((o) => (o === r.index ? null : r.index))}
              onBlur={() => setOpen((o) => (o === r.index ? null : o))}
            >
              <span className="hud-portrait hud-portrait-small">
                <PlayerPortrait outfit="b" shirt={shirtOf(r.index)} decorative />
                <span className="hud-rank" aria-hidden="true">{r.rank}º</span>
                {r.bot && <span className="hud-bot" aria-hidden="true"><HudIcon name="bot" size={12} /></span>}
              </span>
              <span className="hud-rival-name" aria-hidden="true">{r.name}</span>
            </button>
            <div className="hud-tip hud-rival-tip" id={tip} role="tooltip">
              <strong>{r.name}{r.bot && <small className="fl-bot-tag">bot</small>} · {r.rank}º lugar</strong>
              <span className="ts-points">{r.score} pts</span>
              <ul>
                {(["health", "education", "happiness", "stress"] as const).map((key) => (
                  <li key={key}>{hudStatLabels[key]} <b>{r[key]}</b></li>
                ))}
                <li>Dinheiro <b>${r.money}</b></li>
              </ul>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

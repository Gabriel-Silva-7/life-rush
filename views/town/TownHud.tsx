import type { ReactNode } from "react";
import balance from "../../content/balance.json";
import type { GameView } from "../../rules";
import { weatherText } from "../../viewkit/flow";
import type { Outfit } from "../../viewkit/scene";
import { restStatus } from "../../viewkit/describe";
import { FRIDGE_PLACES } from "../../viewkit/venues";
import { PlayerPortrait } from "./PlayerPortrait";
import { StatIcon, TransportIcon } from "./icons";
import type { StatKind } from "./icons";

const METERS: readonly { key: "health" | "education" | "happiness" | "stress"; label: string }[] = [
  { key: "health", label: "Saúde" },
  { key: "education", label: "Educação" },
  { key: "happiness", label: "Felicidade" },
  { key: "stress", label: "Estresse" },
];

function Meter({ kind, label, value, max }: { kind: StatKind; label: string; value: number; max: number }) {
  return (
    <li className="ts-meter" data-stat={kind} aria-label={`${label}: ${value} de ${max}`}>
      <StatIcon kind={kind} size={18} />
      <span className="ts-meter-value" aria-hidden="true">{value}</span>
      <span className="ts-meter-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }} /></span>
    </li>
  );
}

/** HUD compacto: retrato, semana, horas, dinheiro, os quatro atributos e (onde importa) a geladeira. Só lê o estado. */
export function TownHud({ state, outfit, cost, playerName, trailing }: { state: GameView; outfit: Outfit; cost: number | null; playerName?: string; trailing?: ReactNode }) {
  const { player } = state;
  const max = balance.limits.attribute.max;
  const pct = Math.max(0, Math.min(100, (state.hours / balance.hoursPerWeek) * 100));
  return (
    <header className="town-status" aria-label="Seu personagem">
      <PlayerPortrait outfit={outfit} />
      <div className="town-status-info">
        <h1>Life Rush</h1>
        {trailing}
        {playerName && <p className="ts-turn">Vez de <strong>{playerName}</strong></p>}
        <dl className="proto-stats">
          <div><dt>Semana</dt><dd>{state.week}</dd></div>
          {state.weatherExtra > 0 && (
            <div className="ts-weather"><dt className="sr-only">Clima</dt><dd data-weather={state.weather} aria-label={`Clima: ${weatherText(state.weather, state.weatherExtra)}`}>Chuva +{state.weatherExtra} h</dd></div>
          )}
          <div className="proto-hours"><dt className="sr-only">Horas</dt><dd aria-label="Horas restantes">{state.hours} h</dd></div>
          <div className="ts-money"><dt className="sr-only">Dinheiro</dt><dd aria-label={`Dinheiro: ${player.money} moedas`}><StatIcon kind="money" size={16} />{player.money}</dd></div>
          {cost !== null && <div className="proto-cost-row"><dt className="sr-only">Custo</dt><dd className="proto-cost" aria-label={`Custo da caminhada: ${cost} horas`}>−{cost} h</dd></div>}
        </dl>
        <div className="town-hours-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
        <ul className="ts-meters" aria-label="Atributos">
          {METERS.map((meter) => (
            <Meter key={meter.key} kind={meter.key} label={meter.label} value={player[meter.key]} max={max} />
          ))}
          {FRIDGE_PLACES.has(state.placeId) && (
            <li
              className="ts-meter ts-fridge"
              data-stat="fridge"
              data-owned={player.equipment.fridge ? "true" : "false"}
              aria-label={player.equipment.fridge ? `Geladeira: ${player.fridge} de ${balance.limits.fridge.max} refeições` : "Sem geladeira"}
            >
              <StatIcon kind="fridge" size={18} />
              <span className="ts-meter-value" aria-hidden="true">{player.equipment.fridge ? `${player.fridge}/${balance.limits.fridge.max}` : "sem"}</span>
            </li>
          )}
          {player.transport.car && (
            <li className="ts-meter ts-ride" data-stat="car" aria-label="Você tem um carro: viagens mais curtas e grátis">
              <TransportIcon kind="car" size={18} />
              <span className="ts-meter-value" aria-hidden="true">Carro</span>
            </li>
          )}
          {player.transport.ticket && (
            <li className="ts-meter ts-ride" data-stat="ticket" aria-label="Bilhete de ônibus guardado para a próxima viagem">
              <TransportIcon kind="ticket" size={18} />
              <span className="ts-meter-value" aria-hidden="true">Bilhete</span>
            </li>
          )}
          {player.transport.pass > 0 && (
            <li
              className="ts-meter ts-ride"
              data-stat="pass"
              aria-label={`Passe de ônibus ativo: tarifa $0, ${player.transport.pass} ${player.transport.pass === 1 ? "semana restante" : "semanas restantes"}`}
            >
              <TransportIcon kind="pass" size={18} />
              <span className="ts-meter-value" aria-hidden="true">Passe ×{player.transport.pass}</span>
            </li>
          )}
          {player.restBonus && (
            <li className="ts-meter ts-sleep" data-stat="sleep" aria-label={restStatus(player) ?? undefined}>
              <StatIcon kind="hours" size={18} />
              <span className="ts-meter-value" aria-hidden="true">−1 h ×{player.restBonus.charges}</span>
            </li>
          )}
        </ul>
      </div>
    </header>
  );
}

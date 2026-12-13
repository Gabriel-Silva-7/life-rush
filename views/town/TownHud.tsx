import { useEffect, useId, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import balance from "../../content/balance.json";
import { petById } from "../../rules";
import type { GameView } from "../../rules";
import { weatherText } from "../../viewkit/flow";
import type { Outfit } from "../../viewkit/scene";
import { restStatus } from "../../viewkit/describe";
import { activeEffects, hudStatLabels, jobStatus, rentBadge, walletItems } from "../../viewkit/hud";
import { FRIDGE_PLACES } from "../../viewkit/venues";
import type { HoursPreview } from "../../viewkit/hours";
import { NewsBadge } from "../flow/Gazeta";
import type { HudScore, ScoredStat } from "../../viewkit/scoreHud";
import { EffectIcon, JobIcon } from "./effects";
import "./hud.css";
import { Portrait } from "./Portrait";
import { PetIcon } from "./PetArt";
import { StatIcon, TransportIcon } from "./icons";
import { playerColor, townLabelOf } from "../../viewkit/town";
import { statRule } from "../../viewkit/hudCorners";
import { carTravelBenefit } from "../../viewkit/travel";
import { HudIcon } from "./hud/HudIcon";
import type { HudIconName } from "./hud/HudIcon";

const SCORED = ["health", "education", "happiness"] as const;

function Bar({ value, max }: { value: number; max: number }) {
  return <span className="ts-meter-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }} /></span>;
}

/** O estresse não rende pontos (só desconta acima de um limite): chip pequeno, com o desconto quando há. */
function StressChip({ value, max, penalty }: { value: number; max: number; penalty: number }) {
  const label = hudStatLabels.stress;
  return (
    <li className="ts-chip ts-meter ts-stress" data-stat="stress" aria-label={`${label}: ${value} de ${max}${penalty > 0 ? `, tira ${penalty} ${penalty === 1 ? "pt" : "pts"}` : ""}`}>
      <StatIcon kind="stress" size={16} />
      <span className="ts-meter-label" aria-hidden="true">{label}</span>
      <span className="ts-meter-value" aria-hidden="true">{value}</span>
      {penalty > 0 && <span className="ts-points" data-tone="minus" aria-hidden="true">−{penalty} pts</span>}
    </li>
  );
}

/** Um número que pontua, em destaque: nome escrito, valor e (quando a pontuação o conta) os pontos que rende. */
function Scored({ stat, max }: { stat: ScoredStat; max: number }) {
  return (
    <li className="ts-meter ts-score" data-stat={stat.key} data-scored={stat.points !== null ? "true" : "false"} aria-label={stat.aria}>
      <span className="ts-meter-label" aria-hidden="true">{stat.label}</span>
      {stat.key === "career" ? <JobIcon size={20} /> : <StatIcon kind={stat.key} size={20} />}
      <span className="ts-meter-value" aria-hidden="true">{stat.text}</span>
      {stat.points !== null && <span className="ts-points" aria-hidden="true">{stat.points} pts</span>}
      {stat.value !== null && <Bar value={stat.value} max={max} />}
    </li>
  );
}

const BARS: readonly { key: "health" | "education" | "happiness" | "stress"; icon: HudIconName }[] = [
  { key: "health", icon: "saude" },
  { key: "education", icon: "educacao" },
  { key: "happiness", icon: "felicidade" },
  { key: "stress", icon: "estresse" },
];

/**
 * HUD do jogador (canto de cima, à esquerda). Fechado, é um cartão limpo: retrato com o anel da cor do jogador e o selo
 * de posição, nome, dinheiro na mão e quatro mini-barras com ícone, sem números. Os números e o detalhe ficam na ficha,
 * que abre ao passar o mouse no retrato (desktop), ao tocar (celular, como folha de baixo) e pelo teclado; cada
 * mini-barra tem o seu detalhe curto. `score` vem pronto (`hudScoreOf`): sem ele, o HUD não mostra pontos. Só lê o
 * estado.
 */
export function TownHud({ state, cost, playerName, ownTurn = false, trailing, score = null }: { state: GameView; outfit: Outfit; cost: number | null; playerName?: string; ownTurn?: boolean; trailing?: ReactNode; preview?: HoursPreview | null; score?: HudScore | null }) {
  const { player } = state;
  const max = balance.limits.attribute.max;
  const job = jobStatus(player.job);
  const effects = score?.effects ?? activeEffects(player).map((effect) => ({ id: effect.id, text: effect.label, detail: effect.detail }));
  const scored: readonly ScoredStat[] = score?.stats ?? [
    ...SCORED.map((key) => ({ key, label: hudStatLabels[key], value: player[key], text: String(player[key]), points: null, aria: `${hudStatLabels[key]}: ${player[key]} de ${max}` })),
    { key: "career" as const, label: "Carreira", value: null, text: job.kind === "job" ? job.title : "Sem emprego", points: null, aria: `Carreira: ${job.kind === "job" ? job.title : "Sem emprego"}` },
  ];
  // Geladeira: o estoque aparece onde se come; "sem geladeira" é pendência (canto de baixo), não fica na ficha.
  const fridgeHere = FRIDGE_PLACES.has(state.placeId) && player.equipment.fridge;
  const hasGear = fridgeHere || player.transport.car || player.transport.ticket || player.transport.pass > 0 || player.restBonus !== null;
  const placeName = townLabelOf(state.placeId) ?? state.placeId;
  const rent = score ? score.rent : rentBadge(player, state.week);
  const me = state.players[state.viewer];
  const name = me?.name ?? playerName ?? "Você";
  const fichaId = useId();
  const petId = player.pet.id;
  const petLabel = petId ? petById(petId)?.label ?? petId : null;
  // Ficha aberta por toque ou clique (fica até fechar). O passar do mouse e o foco abrem só pelo CSS.
  const [open, setOpen] = useState(false);
  // Trocou a vez (hot-seat): a ficha fecha, para não mostrar o detalhe de um jogador ao próximo.
  useEffect(() => setOpen(false), [state.viewer]);
  // "1º lugar, empatado com o 2º" → o que vem depois do lugar, em texto menor.
  const standingRest = score ? score.standing.text.replace(/^\d+º lugar,?\s*/, "") : "";
  const pointsOf = (key: string) => (key === "stress" ? (score && score.stressPenalty > 0 ? -score.stressPenalty : null) : (score?.stats.find((stat) => stat.key === key)?.points ?? null));
  return (
    <header
      className="town-status hud-root"
      aria-label="Seu personagem"
      data-homeless={player.housing.homeless ? "true" : undefined}
      data-open={open ? "true" : undefined}
      data-player={state.viewer}
      style={{ "--player-color": playerColor(state.viewer) } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <div className="hud-card">
        <button type="button" className="hud-who" aria-expanded={open} aria-controls={fichaId} aria-label={`Ficha de ${name}${score ? `: ${score.standing.text}, ${score.total} pontos` : ""}${petLabel ? `, pet: ${petLabel}` : ""}`} onClick={() => setOpen((o) => !o)}>
          <span className="hud-portrait">
            <Portrait id={me?.portraitId} />
            {petId && <span className="hud-companion"><PetIcon id={petId} size={32} /></span>}
            {score && <span className="hud-rank" data-rank={score.standing.rank} aria-hidden="true">{score.standing.rank}º</span>}
          </span>
          <span className="hud-name">{name}</span>
        </button>
        {/* Online (cada um no seu aparelho): a vez é deste jogador. */}
        {ownTurn && <p className="hud-turn-chip">Sua vez</p>}
        <button type="button" className="hud-money" aria-label={`Dinheiro na mão: ${player.cash}`} aria-controls={fichaId} onClick={() => setOpen((o) => !o)}>
          <HudIcon name="dinheiro" size={18} />
          <span aria-hidden="true">{player.cash}</span>
        </button>
        <ul className="hud-bars" aria-label="Atributos">
          {BARS.map(({ key, icon }) => {
            const value = player[key];
            const points = pointsOf(key);
            const label = hudStatLabels[key];
            return (
              <li key={key}>
                <button type="button" className="hud-bar" data-stat={key} aria-label={`${label} ${value}`} aria-describedby={`${fichaId}-${key}`} aria-controls={fichaId} onClick={() => setOpen((o) => !o)}>
                  <HudIcon name={icon} size={18} />
                  <span className="hud-bar-track" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }} /></span>
                  <span className="hud-tip" id={`${fichaId}-${key}`} role="tooltip">
                    <strong><HudIcon name={icon} size={16} /> {label}</strong>
                    <span className="hud-tip-row">
                      <Bar value={value} max={max} />
                      <b>{value}</b>
                      {points !== null && <span className="ts-points" data-tone={points < 0 ? "minus" : undefined}>{points < 0 ? `−${-points}` : points} pts</span>}
                    </span>
                    <small>{statRule[key]}</small>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {trailing}
      </div>
      <button type="button" className="hud-backdrop" aria-label="Fechar ficha" tabIndex={-1} onClick={() => setOpen(false)} />
      <div className="hud-ficha" id={fichaId} role="group" aria-label={`Ficha de ${name}`}>
        <span className="hud-grip" aria-hidden="true" />
        <button type="button" className="hud-ficha-close" aria-label="Fechar ficha" onClick={() => setOpen(false)}>
          <HudIcon name="fechar" size={18} />
        </button>
        <div className="hud-ficha-head">
          <span className="hud-portrait hud-portrait-big" aria-hidden="true">
            <Portrait id={me?.portraitId} size="g" />
            {score && <span className="hud-rank">{score.standing.rank}º</span>}
          </span>
          <strong className="hud-ficha-name">{name}</strong>
        </div>
      <div className="town-status-info">
        <h1>Life Rush</h1>
        {!ownTurn && playerName && <p className="ts-turn">Vez de <strong>{playerName}</strong></p>}
        <div className="hud-ficha-top">
          {score ? (
            <p className="ts-chip ts-standing" data-rank={score.standing.rank} aria-label={`Sua posição: ${score.standing.text}. Você tem ${score.total} pontos`}>
              <span aria-hidden="true">
                <strong>{name} · {score.standing.rank}º lugar</strong>
                {standingRest && <small> {standingRest}</small>}
              </span>
            </p>
          ) : (
            <p className="hud-ficha-title"><strong>{name}</strong></p>
          )}
          {score && <span className="ts-points hud-total" aria-hidden="true">{score.total} pts</span>}
        </div>
        <ul className="hud-rows">
          <li className="hud-row">
            <HudIcon name="carreira" size={18} />
            <p className="ts-chip ts-job" title={job.text} data-job={job.kind} data-promoted={job.kind === "job" && job.promoted ? "true" : undefined}>
              <span className="ts-job-text">{job.text}</span>
            </p>
          </li>
          <li className="hud-row hud-place">
            <HudIcon name="moradia" size={18} />
            <strong>{placeName}</strong>
          </li>
          <li className="hud-row hud-money-line">
            <HudIcon name="dinheiro" size={18} />
            <dl className="proto-stats">
              <div className="hud-week-sr"><dt>Semana</dt><dd>{state.week}</dd></div>
              {walletItems(player).map((item) => (
                <div key={item.key} className="ts-money" data-wallet={item.key}>
                  <dt>{item.label}</dt>
                  <dd aria-label={`${item.label}: ${item.value} moedas`}>{item.value}</dd>
                </div>
              ))}
              {score && (
                <div className="ts-money-points">
                  <dt className="sr-only">Pontos do dinheiro</dt>
                  <dd className="ts-points" aria-label={score.money.aria}>{score.money.text}</dd>
                </div>
              )}
            </dl>
          </li>
        </ul>
        <ul className="ts-meters ts-scored" aria-label="O que dá pontos">
          {scored.map((stat) => <Scored key={stat.key} stat={stat} max={max} />)}
        </ul>
        <ul className="hud-stress" aria-label="Estresse">
          <StressChip value={player.stress} max={max} penalty={score?.stressPenalty ?? 0} />
        </ul>
      </div>
      {(effects.length > 0 || rent || state.weatherExtra > 0 || state.news || cost !== null || hasGear) && (
        <div className="ts-extra">
          {effects.length > 0 && (
            <ul className="ts-effects" aria-label="Efeitos ativos">
              {effects.map((effect) => (
                <li key={effect.id} className="ts-chip ts-effect" data-effect={effect.id} title={effect.detail}>
                  <EffectIcon id={effect.id} size={16} />
                  <span>{effect.text}</span>
                  <span className="sr-only">. {effect.detail}</span>
                </li>
              ))}
            </ul>
          )}
          <dl className="hud-extra-stats">
            {state.weatherExtra > 0 && (
              <div className="ts-weather"><dt className="sr-only">Clima</dt><dd data-weather={state.weather} aria-label={`Clima: ${weatherText(state.weather, state.weatherExtra)}`}>Chuva</dd></div>
            )}
            <NewsBadge news={state.news} />

          </dl>
          {rent && (
            <ul className="ts-week" aria-label="Nesta semana">
              <li className="ts-chip ts-rent" data-rent={rent.status} title={rent.detail} aria-label={rent.detail}>
                <span aria-hidden="true">Aluguel <strong className="ts-rent-seal">{rent.label}</strong></span>
              </li>
            </ul>
          )}
          {hasGear && (
            <ul className="ts-gear" aria-label="Itens e bônus">
              {fridgeHere && (
                <li className="ts-meter ts-fridge" data-stat="fridge" data-owned="true" aria-label={`Geladeira: ${player.fridge} de ${balance.limits.fridge.max} refeições`}>
                  <StatIcon kind="fridge" size={18} />
                  <span className="ts-meter-value" aria-hidden="true">Geladeira {player.fridge}/{balance.limits.fridge.max}</span>
                </li>
              )}
              {player.transport.car && (
                <li className="ts-meter ts-ride" data-stat="car" aria-label={`Você tem um carro. ${carTravelBenefit}`} title={carTravelBenefit}>
                  <TransportIcon kind="car" size={18} />
                  <span className="ts-meter-value" aria-hidden="true">Carro · encurta só viagens longas</span>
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
                  <span className="ts-meter-value" aria-hidden="true">sono ×{player.restBonus.charges}</span>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      </div>
    </header>
  );
}

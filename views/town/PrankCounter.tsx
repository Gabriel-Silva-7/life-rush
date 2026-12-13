import { useState } from "react";
import { prankById, prankCounter, prankDefs, prankInsurance } from "../../rules";
import type { Action, GameView, PrankShopEffect, PrankShopTarget } from "../../rules";
import { counterName, counterRules, insuranceLine, prankBlockerText, priceParts, protectedText } from "../../viewkit/sabotage";
import { townLabelOf } from "../../viewkit/town";
import { BotTag } from "../flow/BotTag";
import { useHoursTarget } from "./preview";
import type { TouchArm } from "./preview";

// Balcão da Banca do Zoeiro (dentro do Terminal): escolha do alvo, lista de pegadinhas com o preço final e o motivo
// de cada recusa, o lugar em Fechar lugar e o seguro. Só apresentação: os números e os motivos vêm de `view.prankShop`.

const placeName = (id: string) => townLabelOf(id) ?? id;

function EffectRow({ view, row, effect, dispatch, arm }: { view: GameView; row: PrankShopTarget; effect: PrankShopEffect; dispatch: (action: Action) => void; arm: TouchArm }) {
  const def = prankById(effect.id);
  const shop = view.prankShop;
  const closing = def?.kind === "closePlace";
  const [place, setPlace] = useState<string>("");
  const chosen = closing ? (row.places.includes(place) ? place : row.places[0] ?? "") : undefined;
  const [seen, setSeen] = useState(false);
  const key = `prank:${row.target}:${effect.id}`;
  useHoursTarget(`menu:${key}`, seen || arm.armed === key ? { kind: "counter", label: def?.label ?? effect.id, hours: prankCounter.hours } : null);
  if (!def || !shop) return null;
  // Faltar tempo não bloqueia antes do toque: o jogador descobre tentando.
  const reason = effect.blocker === "insufficient_hours" ? null : effect.blocker;
  const reasonId = `pm-why-${key.replace(/[^\w-]/g, "-")}`;
  const text = reason ? prankBlockerText(reason, { target: row.name, weeks: view.weeks, cash: view.player.cash, price: effect.price, hours: view.hours }) : null;
  return (
    <li className="pm-offer is-product is-prank" data-prank={effect.id} data-blocked={reason ?? undefined}>
      <span className="pm-pet-icon" role="img" aria-label={def.label}>{def.emoji}</span>
      <div className="pm-offer-info">
        <h4>{def.label}</h4>
        <span className="pm-action-price">${effect.price}</span>
        <details className="pm-place-details">
          <summary aria-label={`Prévia: ${def.label}`}>Informações</summary>
          <p>{def.blurb}</p>
          <ul className="pm-chips" aria-label="Efeitos">
            <li className="pm-chip">Estresse +{prankCounter.buyerStress} para você</li>
            <li className="pm-chip is-long">{def.effectText}</li>
          </ul>
          <p className="pm-prank-price">{priceParts(shop, effect, row.behind)}</p>
          {text && <p className="pm-reason" id={reasonId}>{text}</p>}
        </details>
        {closing && row.places.length > 0 && (
          <label className="pm-prank-place">
            Lugar a fechar para {row.name}:{" "}
            <select value={chosen} onChange={(event) => setPlace(event.target.value)}>
              {row.places.map((id) => <option key={id} value={id}>{placeName(id)}</option>)}
            </select>
          </label>
        )}
      </div>
      <button
        type="button"
        className="pm-do"
        aria-disabled={reason ? "true" : undefined}
        aria-describedby={text ? reasonId : undefined}
        data-armed={arm.armed === key && !reason ? "true" : undefined}
        aria-label={`Mandar ${def.label} para ${row.name}, $${effect.price}`}
        onPointerEnter={(event) => event.pointerType === "mouse" && setSeen(true)}
        onPointerLeave={() => setSeen(false)}
        onFocus={() => setSeen(true)}
        onBlur={() => setSeen(false)}
        onClick={() => {
          // O clique recusado ainda chega às regras, que não mudam nada e explicam o motivo.
          if (reason === null && arm.tap(key)) return;
          dispatch({ type: "Prank", effect: effect.id, target: row.target, ...(chosen ? { placeId: chosen } : {}), by: view.viewer });
        }}
      >
        {arm.armed === key && !reason ? "Confirmar" : "Mandar"}
      </button>
    </li>
  );
}

function InsuranceRow({ view, dispatch, arm }: { view: GameView; dispatch: (action: Action) => void; arm: TouchArm }) {
  const shop = view.prankShop;
  const [seen, setSeen] = useState(false);
  useHoursTarget("menu:prank:insurance", seen || arm.armed === "insurance" ? { kind: "counter", label: prankInsurance.label, hours: prankInsurance.hours } : null);
  if (!shop) return null;
  const reason = shop.insurance.insured || shop.insurance.blocker === "insufficient_hours" ? null : shop.insurance.blocker;
  const text = reason ? prankBlockerText(reason, { weeks: view.weeks, cash: view.player.cash, price: shop.insurance.price, hours: view.hours }) : null;
  return (
    <li className="pm-offer is-product is-prank" data-prank="insurance" data-owned={shop.insurance.insured ? "true" : undefined} data-blocked={reason ?? undefined}>
      <span className="pm-pet-icon" role="img" aria-label={prankInsurance.label}>{prankInsurance.emoji}</span>
      <div className="pm-offer-info">
        <h4>{prankInsurance.label}</h4>
        <span className="pm-action-price">${shop.insurance.price}</span>
        <details className="pm-place-details">
          <summary aria-label={`Prévia: ${prankInsurance.label}`}>Informações</summary>
          <p>{insuranceLine(shop)}</p>
          {shop.insurance.insured && <p className="pm-owned">Seguro ativo.</p>}
          {text && <p className="pm-reason" id="pm-why-insurance">{text}</p>}
        </details>
      </div>
      <button
        type="button"
        className="pm-do"
        aria-disabled={reason || shop.insurance.insured ? "true" : undefined}
        aria-describedby={text ? "pm-why-insurance" : undefined}
        data-armed={arm.armed === "insurance" && !reason ? "true" : undefined}
        onPointerEnter={(event) => event.pointerType === "mouse" && setSeen(true)}
        onPointerLeave={() => setSeen(false)}
        onFocus={() => setSeen(true)}
        onBlur={() => setSeen(false)}
        onClick={() => {
          if (reason === null && !shop.insurance.insured && arm.tap("insurance")) return;
          dispatch({ type: "BuyInsurance", by: view.viewer });
        }}
      >
        {shop.insurance.insured ? "Ativo" : arm.armed === "insurance" ? "Confirmar" : "Comprar"}
      </button>
    </li>
  );
}

/** A seção da Banca do Zoeiro no menu do Terminal. */
export function PrankCounter({ view, dispatch, arm }: { view: GameView; dispatch: (action: Action) => void; arm: TouchArm }) {
  const shop = view.prankShop;
  const [picked, setPicked] = useState<number | null>(null);
  if (!shop || shop.targets.length === 0) return null;
  const row = shop.targets.find((target) => target.target === picked) ?? shop.targets[0];
  return (
    <div className="pm-section pm-prank" role="group" aria-labelledby="pm-sec-prank" data-section="prank">
      <h4 id="pm-sec-prank" className="pm-section-title">Balcão {counterName}</h4>
      <div className="pm-prank-targets" role="radiogroup" aria-label="Alvo da pegadinha">
        {shop.targets.map((target) => (
          <button
            key={target.target}
            type="button"
            role="radio"
            aria-checked={target.target === row.target}
            className="pm-prank-target"
            data-target={target.target}
            onClick={() => setPicked(target.target)}
          >
            <span className="pm-prank-name">{target.name}</span>
            {view.players[target.target]?.kind === "bot" && <BotTag />}
            {target.leader && <small> · líder isolado</small>}
            {target.behind && <small> · atrás de você (preço ×2)</small>}
          </button>
        ))}
      </div>
      <ul className="pm-offers is-shop" aria-label={`Pegadinhas para ${row.name}`}>
        {prankDefs.map((def) => {
          const effect = row.effects.find((item) => item.id === def.id);
          return effect ? <EffectRow key={`${row.target}:${def.id}`} view={view} row={row} effect={effect} dispatch={dispatch} arm={arm} /> : null;
        })}
      </ul>
      <ul className="pm-offers is-shop" aria-label="Seguro">
        <InsuranceRow view={view} dispatch={dispatch} arm={arm} />
      </ul>
      <details className="pm-place-details">
        <summary>Sobre as pegadinhas</summary>
        <ul className="pm-prank-rules">
          {counterRules().map((line) => <li key={line}>{line}</li>)}
        </ul>
        <p className="pm-prank-note">{protectedText(placeName)}</p>
      </details>
    </div>
  );
}

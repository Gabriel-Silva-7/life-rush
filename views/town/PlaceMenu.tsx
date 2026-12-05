import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import balance from "../../content/balance.json";
import { livesAt, offerBlocker, offerHours, offerPrice, passWeeks, sleepLevel, sleepLevels } from "../../rules";
import type { Action, GameEvent, GameView, Offer } from "../../rules";
import { blockerText, describeEvent, effectLabels, equipmentNames, jobLabels, restStatus, sleepEffectLabels } from "../../viewkit/describe";
import { FRIDGE_PLACES, hasProvisional, placeNotice, venueById, venueKind, venueText, visibleOffers } from "../../viewkit/venues";
import type { InteriorStage, VenueKind } from "../../viewkit/venues";
import { townLabelOf } from "../../viewkit/town";
import { BasketIcon, FurnitureIcon, PlaceGlyph, StatIcon, TransportIcon } from "./icons";

// Slot flexível de arte de interior: qualquer arquivo `src/assets/town/interior/<placeId>.webp` entra sozinho.
// Apartamento e cobertura têm um arquivo por estágio (`home.webp`, `home--geladeira.webp`, `home--cama.webp`,
// `home--geladeira-cama.webp`, `cobertura--cama-luxuosa.webp`); o menu só renderiza (e portanto só baixa) a arte
// do estágio atual.
const interiorArt = import.meta.glob<string>("../../src/assets/town/interior/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const artFor = (placeId: string, stage: InteriorStage | null): string | undefined =>
  interiorArt[`../../src/assets/town/interior/${placeId}${stage ? `--${stage}` : ""}.webp`] ??
  interiorArt[`../../src/assets/town/interior/${placeId}.webp`];

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const FRIDGE_MAX = balance.limits.fridge.max;

const offerKey = (offer: Offer) => `${offer.actionId}:${offer.job ?? ""}`;

function FridgeDots({ stock }: { stock: number }) {
  return (
    <span className="pm-dots" aria-hidden="true">
      {Array.from({ length: FRIDGE_MAX }, (_, index) => (
        <i key={index} className={index < stock ? "is-full" : undefined} />
      ))}
    </span>
  );
}

function OfferCard({
  offer,
  state,
  kind,
  dispatch,
}: {
  offer: Offer;
  state: GameView;
  kind: VenueKind;
  dispatch: (action: Action) => void;
}) {
  const reason = offerBlocker(state.player, offer);
  const passWeeksLeft = state.player.transport.pass;
  // O passe ativo (2 semanas ou mais) aparece como "ativo"; na última semana a renovação está liberada.
  const owned = reason === "already_owned" || reason === "pass_active";
  const renewable = Boolean(offer.pass) && passWeeksLeft === 1;
  const store = kind === "store";
  const transport = kind === "transport";
  const product = kind === "shop" || store || transport;
  const level = offer.fridge >= 8 ? 3 : offer.fridge >= 4 ? 2 : 1;
  const cost = offerPrice(offer);
  const price = cost === 0 ? "grátis" : `$${cost}`;
  // O custo mostrado é o cobrado: já inclui o desconto do sono.
  const hours = offerHours(state.player, offer);
  const saved = offer.hours - hours;
  const labels = offer.sleeps ? sleepEffectLabels(sleepLevel(state.player)) : effectLabels(offer);
  const luxuryWaiting = offer.unlock === "luxuryBed" && owned && !livesAt("cobertura", state.player.housing);
  const buttonText = owned
    ? offer.moves
      ? "Você mora aqui"
      : offer.ticket
        ? "Bilhete guardado"
        : offer.pass
          ? "Passe ativo"
          : offer.vehicle
            ? "Comprado"
            : "Comprada"
    : renewable
      ? "Renovar passe"
      : store || offer.unlock || transport
        ? "Comprar"
      : offer.moves
        ? "Mudar-se"
        : offer.label;
  const ownedNote = offer.moves
    ? "Você mora na cobertura."
    : offer.ticket
      ? "Bilhete guardado: vale para a sua próxima viagem de ônibus (um por vez)."
      : offer.pass
        ? `Passe ativo: ${passWeeksLeft} ${passWeeksLeft === 1 ? "semana restante" : "semanas restantes"} (conta nas viradas de semana). Ônibus com tarifa $0.`
        : offer.vehicle
        ? "O carro é seu: todas as viagens ficam mais curtas, de graça."
        : luxuryWaiting
          ? "Comprada. Entra em ação quando você morar na cobertura."
          : "Comprada: já é sua.";
  return (
    <li
      className={`pm-offer${product ? " is-product" : ""}${store ? " is-furniture" : ""}${offer.unlock || offer.moves || offer.vehicle || offer.ticket || offer.pass ? " is-upgrade" : ""}${offer.kind === "work" ? " is-income" : ""}`}
      data-action={offer.actionId}
      data-blocked={reason ?? undefined}
      data-owned={owned ? "true" : undefined}
    >
      {kind === "shop" && <BasketIcon level={level as 1 | 2 | 3} size={58} />}
      {store && offer.unlock && <FurnitureIcon kind={offer.unlock} size={58} />}
      {transport && <TransportIcon kind={offer.vehicle ? "car" : offer.pass ? "pass" : "ticket"} size={58} />}
      <div className="pm-offer-info">
        <h4>{offer.label}</h4>
        <p>{offer.blurb}</p>
        <ul className="pm-chips" aria-label="Custo e efeitos">
          <li className="pm-chip is-time">{hours === 0 ? "sem gastar horas" : `${hours} h`}</li>
          {saved > 0 && <li className="pm-chip is-saving">−{saved} h pelo sono</li>}
          <li className="pm-chip is-price">{price}</li>
          {[...jobLabels(offer, state.player), ...labels].map((label) => (
            <li key={label} className={`pm-chip${label.length > 24 ? " is-long" : ""}`}>{label}</li>
          ))}
        </ul>
        {owned && <p className="pm-owned"><span aria-hidden="true">✓</span> {ownedNote}</p>}
        {renewable && (
          <p className="pm-owned">
            <span aria-hidden="true">↻</span> Passe ativo: última semana de validade. Renovar reinicia a duração para {passWeeks} semanas (nunca soma) e cobra ${cost} de novo.
          </p>
        )}
        {reason && !owned && (
          <p className="pm-reason">{kind === "shop" && reason === "no_fridge" ? "Precisa de geladeira." : blockerText(reason, offer, state, townLabelOf)}</p>
        )}
      </div>
      {/* aria-disabled (e não disabled): o clique ainda chega às regras, que recusam sem mudar nada e explicam o motivo. */}
      <button
        type="button"
        className="pm-do"
        aria-disabled={reason ? "true" : undefined}
        aria-label={`${offer.label}, ${hours === 0 ? "sem gastar horas" : `${hours} h`}, ${price}${owned ? (offer.moves ? ", você já mora aqui" : offer.ticket ? ", bilhete já guardado" : offer.pass ? `, passe ativo, ${passWeeksLeft} semanas restantes` : offer.vehicle ? ", já comprado" : ", já comprada") : ""}`}
        onClick={() =>
          dispatch(
            offer.kind === "apply" && offer.job
              ? { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId, params: { jobId: offer.job } }
              : { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId },
          )
        }
      >
        {buttonText}
      </button>
    </li>
  );
}

export interface PlaceMenuProps {
  readonly state: GameView;
  readonly events: readonly GameEvent[];
  readonly dispatch: (action: Action) => void;
  readonly onClose: () => void;
}

/** Menu do lugar atual: nome, interior (arte ou glifo), ações reais do catálogo e, onde não há ação, visita sem ação. */
export function PlaceMenu({ state, events, dispatch, onClose }: PlaceMenuProps) {
  const dialog = useRef<HTMLElement>(null);
  const placeId = state.placeId;
  const name = townLabelOf(placeId) ?? placeId;
  const venue = venueById[placeId];
  const { player } = state;
  const all = visibleOffers(state, placeId);
  // O que já foi comprado ou conquistado desce para o fim da lista; o próximo passo fica no topo.
  const isDone = (offer: Offer) =>
    offer.unlock
      ? player.equipment[offer.unlock]
      : offer.moves
        ? player.housing.tier === offer.moves
        : offer.vehicle
          ? player.transport[offer.vehicle]
          : offer.ticket
            ? player.transport.ticket
            : offer.pass
              ? player.transport.pass >= 2
              : false;
  const ordered = [...all].sort((a, b) => Number(isDone(a)) - Number(isDone(b)));
  const kind = venueKind(placeId);
  const compact = kind === "shop" || kind === "store" || kind === "transport";
  const text = venueText(placeId, player);
  const art = artFor(placeId, text.stage);
  const notice = placeNotice(state, placeId);
  const lives = livesAt(placeId, player.housing);
  const resident = lives && (placeId === "home" || placeId === "cobertura");
  const showFridge = FRIDGE_PLACES.has(placeId);
  const ownsFridge = player.equipment.fridge;
  const bonus = restStatus(player);
  const owned = (Object.keys(player.equipment) as (keyof typeof player.equipment)[]).filter((id) => player.equipment[id]);

  useEffect(() => {
    dialog.current?.focus();
  }, [placeId]);

  const last = events.at(-1);
  const feedback = last?.type === "ActionDone" || last?.type === "ActionRejected" ? describeEvent(last, state, townLabelOf) : "";

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const lastItem = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault();
      lastItem.focus();
    } else if (!event.shiftKey && document.activeElement === lastItem) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="place-scrim" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialog}
        className="place-menu"
        data-place={placeId}
        data-kind={kind}
        role="dialog"
        aria-modal="true"
        aria-labelledby="place-menu-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="pm-head">
          <span className="pm-glyph"><PlaceGlyph id={placeId} size={38} /></span>
          <div className="pm-title">
            <p className="pm-kicker">Você está em</p>
            <h3 id="place-menu-title">{name}</h3>
            {venue && <p className="pm-tagline">{venue.tagline}</p>}
          </div>
          <button type="button" className="pm-close" aria-label="Fechar menu" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className={`pm-body${compact ? " is-shop" : ""}`}>
          {!compact && (
          <figure className={`pm-art${art ? " has-art" : ""}`} data-stage={text.stage ?? "inicial"}>
            {art ? (
              <>
                <img key={art} src={art} alt={text.artAlt ?? `Interior: ${name}`} decoding="async" draggable={false} />
                {showFridge && resident && ownsFridge && venue?.fridgeAt && (
                  <span
                    className="pm-fridge-badge"
                    style={{ left: `${venue.fridgeAt[0]}%`, top: `${venue.fridgeAt[1]}%` }}
                    role="img"
                    aria-label={`Geladeira: ${player.fridge} de ${FRIDGE_MAX} refeições`}
                  >
                    <StatIcon kind="fridge" size={16} />
                    {player.fridge}/{FRIDGE_MAX}
                  </span>
                )}
              </>
            ) : (
              <div className="pm-art-fallback" data-art="slot">
                <PlaceGlyph id={placeId} size={84} />
              </div>
            )}
          </figure>
          )}

          <div className="pm-side">
            <dl className="pm-wallet" aria-label="Seus recursos">
              <div><dt>Horas</dt><dd>{state.hours} h</dd></div>
              <div><dt>Dinheiro</dt><dd>${player.money}</dd></div>
              {kind === "transport" && (
                <div className="pm-transport-stat" data-owned={player.transport.car ? "true" : "false"}>
                  <dt>Carro</dt>
                  <dd>{player.transport.car ? "seu" : "ainda não tem"}</dd>
                </div>
              )}
              {kind === "transport" && (
                <div className="pm-transport-stat" data-owned={player.transport.ticket ? "true" : "false"}>
                  <dt>Bilhete</dt>
                  <dd>{player.transport.ticket ? "guardado" : "nenhum"}</dd>
                </div>
              )}
              {kind === "transport" && (
                <div className="pm-transport-stat" data-owned={player.transport.pass > 0 ? "true" : "false"}>
                  <dt>Passe</dt>
                  <dd>{player.transport.pass > 0 ? `${player.transport.pass} ${player.transport.pass === 1 ? "semana" : "semanas"}` : "nenhum"}</dd>
                </div>
              )}
              {showFridge && (
                <div className="pm-fridge-stat" data-owned={ownsFridge ? "true" : "false"}>
                  <dt>Geladeira</dt>
                  <dd>{ownsFridge ? `${player.fridge}/${FRIDGE_MAX}` : "ainda não tem"}</dd>
                  {kind === "shop" && ownsFridge && <FridgeDots stock={player.fridge} />}
                </div>
              )}
            </dl>

            <p className="pm-feedback" role="status">{feedback}</p>

            {text.about && <p className="pm-about">{text.about}</p>}

            {kind === "store" && (
              <p className="pm-owns">
                <strong>Seus bens:</strong> {owned.length > 0 ? owned.map((id) => equipmentNames[id]).join(", ") : "nenhum ainda"}.
              </p>
            )}

            {resident && (
              <div className="pm-sleep" data-active={bonus ? "true" : "false"}>
                <p><strong>Seu sono hoje:</strong> {sleepLevels[sleepLevel(player)].label}</p>
                <p>{bonus ?? "Sem bônus de tempo agora: dormir numa cama renova o bônus (não acumula e acaba na virada da semana)."}</p>
              </div>
            )}

            {kind === "shop" && !ownsFridge && (
              <p className="pm-gate" role="note">
                {blockerText("no_fridge", all.find((offer) => offer.fridge > 0) as Offer, state, townLabelOf)}
              </p>
            )}

            {notice && <p className="pm-gate" role="note" data-tone={resident ? "need" : "info"}>{notice}</p>}

            {kind === "visit" ? (
              <p className="pm-visit">
                <strong>Visita sem ação.</strong> Este lugar ainda não tem nada para fazer no MVP: você só passa por aqui, sem gastar horas nem dinheiro.
              </p>
            ) : ordered.length === 0 ? null : kind === "shop" ? (
              <>
                <ul className="pm-offers is-shop" aria-label="Vitrine">
                  {ordered.filter((offer) => offer.fridge > 0).map((offer) => (
                    <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} />
                  ))}
                </ul>
                {ordered.some((offer) => offer.fridge <= 0) && (
                  <ul className="pm-offers" aria-label="Trabalho">
                    {ordered.filter((offer) => offer.fridge <= 0).map((offer) => (
                      <OfferCard key={offerKey(offer)} offer={offer} state={state} kind="actions" dispatch={dispatch} />
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <ul className={`pm-offers${compact ? " is-shop" : ""}`} aria-label={kind === "store" ? "Bens da loja" : kind === "transport" ? "Transporte" : "Ações disponíveis"}>
                {ordered.map((offer) => (
                  <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} />
                ))}
              </ul>
            )}

            {venue?.future && <p className="pm-future"><strong>Em breve:</strong> {venue.future}</p>}
            {hasProvisional(all) && <p className="pm-note">Preços e efeitos marcados aqui são provisórios e podem mudar no balanceamento.</p>}
          </div>
        </div>

        <footer className="pm-foot">
          <button type="button" className="pm-back" onClick={onClose}>Voltar ao mapa</button>
        </footer>
      </section>
    </div>
  );
}

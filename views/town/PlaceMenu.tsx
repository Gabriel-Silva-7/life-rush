import { useModalFocus } from "../../viewkit/modalFocus";
import { NextObjective } from "../flow/NextObjective";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import balance from "../../content/balance.json";
import { careerLevel, jobById, jobs, livesAt, passWeeks, prankCounter, shiftHours, sleepLevel, sleepLevels } from "../../rules";
import type { Action, ActionRejection, GameEvent, GameView, Offer } from "../../rules";
import type { ViewProps } from "../../viewkit";
import { blockerText, describeEvent, equipmentNames, jobLabels, offerBlurb, offerNotes, restStatus, savingText } from "../../viewkit/describe";
import { previewOf, previewSpoken, requirementText, visibleBlocker, visibleRequirements } from "../../viewkit/actionPreview";
import { SEMANA_CHEIA } from "../../viewkit/time";
import { FRIDGE_PLACES, menuSections, placeNotice, venueById, venueKind, venueText, visibleOffers } from "../../viewkit/venues";
import type { VenueKind } from "../../viewkit/venues";
import { buyNotice, petOfferChips } from "../../viewkit/pets";
import { hiredText, inPlace, jobListing, jobSwitch } from "../../viewkit/jobs";
import { carTravelBenefit, goThere } from "../../viewkit/travel";
import { townLabelOf } from "../../viewkit/town";
import { BankPanel } from "./BankPanel";
import { PrankCounter } from "./PrankCounter";
import { closedReason } from "../../viewkit/sabotage";
import type { HoursPreview } from "../../viewkit/hours";
import { PlaceGlyph, StatIcon } from "./icons";
import { useFeedback } from "../feedback/FeedbackLayer";
import { useHoursTarget, useTouchArm } from "./preview";
import type { TouchArm } from "./preview";
import { MusicToggle, SoundToggle } from "../../viewkit/sound";
import { OfferArt } from "./OfferArt";
import { PlaceHud } from "./PlaceHud";
import { StageCharacter, preloadStageCharacter } from "./StageCharacter";
import { actionReaction, speakerAt, venueLine, venueResult } from "./venueReaction";
import { ActionPreview } from "./ActionPreview";
import { ArtImage, artFor, townArt } from "./ArtPicture";
import { petScene, sceneAlt } from "../../viewkit/petArt";
import { PetOverlay } from "./PetArt";
import { imagesSettled, pageIdle, warmArt, whenIdle } from "../../viewkit/preload";
import { HomeChange, homeChange } from "./HomeChange";
import type { HomeComparison } from "./HomeChange";

/**
 * Durante a viagem, adianta o interior do destino para o menu da chegada. Parado no mapa, aguarda o carregamento
 * das imagens da tela antes de adiantar o interior do lugar atual.
 */
export function useWarmPlaceArt(state: GameView, destination?: string) {
  const placeId = destination ?? state.placeId;
  const art = artFor(placeId, venueText(placeId, state.player).stage);
  useEffect(() => {
    if (!art) return;
    if (destination) {
      void warmArt(art, 1);
      return;
    }
    const host = pageIdle();
    if (!host) return;
    let live = true;
    const cancel = whenIdle(() => {
      void imagesSettled(document.images).then(() => {
        if (live) void warmArt(art, 1);
      });
    }, host);
    return () => {
      live = false;
      cancel();
    };
  }, [art, destination]);
}

const FRIDGE_MAX = balance.limits.fridge.max;
const jobLevels = [...new Set(jobs.map((job) => job.level))].sort((a, b) => a - b);

type Destination = ViewProps["destinations"][number];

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

function useMedia(query: string): boolean {
  const list = useMemo(() => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null), [query]);
  const [matches, setMatches] = useState(list?.matches ?? false);
  useEffect(() => {
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [list]);
  return matches;
}

/** Toque longo (dedo ou caneta) abre a prévia da ação, sem confirmar nada. */
const LONG_PRESS_MS = 450;

function OfferCard({
  offer,
  state,
  kind,
  dispatch,
  arm,
  onRefused,
  slot = null,
}: {
  offer: Offer;
  state: GameView;
  kind: VenueKind;
  dispatch: (action: Action) => void;
  arm: TouchArm;
  onRefused: (event: GameEvent) => void;
  /** Área própria da prévia no diálogo; `null` = a prévia entra no fluxo da linha. */
  slot?: HTMLElement | null;
}) {
  // Uma conta só: a prévia das regras diz o custo, os efeitos e, no primeiro requisito em falta, o motivo da recusa.
  const preview = previewOf(state, offer);
  // O tempo fica escondido: faltar horas não bloqueia o botão antes do toque. A ação segue à vista e tocável; as regras
  // recusam sem gastar nada e o jogador lê "Não dá mais tempo esta semana".
  const blocker = visibleBlocker(preview);
  const reason: ActionRejection | null = blocker && blocker.id !== "trip" ? (blocker.reason as ActionRejection) : null;
  const feedback = useFeedback();
  // A prévia acompanha o mouse, o foco por teclado, o botão de informações e o toque.
  const key = offerKey(offer);
  const domKey = key.replace(/[^\w-]/g, "-");
  const reasonId = `pm-why-${domKey}`;
  const workplaceId = `pm-workplace-${domKey}`;
  const payId = `pm-pay-${domKey}`;
  const previewId = `pm-preview-${domKey}`;
  const spokenId = `pm-spoken-${domKey}`;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const info = arm.info === key;
  const setInfo = (on: boolean) => arm.setInfo(on ? key : null);
  const armed = arm.armed === key;
  // Só uma ação que pode mesmo ser feita pede o segundo toque; a que não pode só mostra a prévia.
  const awaitingTap = armed && reason === null;
  const job = offer.kind === "apply" && offer.job ? jobById(offer.job) : undefined;
  const open = info || armed || (!job && (hovered || keyboardFocus));
  useHoursTarget(
    `menu:${key}`,
    hovered || focused || armed || info
      ? { kind: "action", placeId: offer.placeId, actionId: offer.actionId, ...(offer.kind === "apply" && offer.job ? { jobId: offer.job } : {}) }
      : null,
  );
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false });
  const stopPress = () => {
    if (press.current.timer) clearTimeout(press.current.timer);
    press.current.timer = null;
  };
  useEffect(() => stopPress, []);
  const passWeeksLeft = state.player.transport.pass;
  const shift = offer.kind === "work" && offer.job ? jobById(offer.job) : undefined;
  const employed = reason === "already_employed";
  // Trocar de emprego só pede confirmação quando a candidatura vale (recusada, ela só explica o motivo).
  const swap = reason === null ? jobSwitch(state.player.job, offer) : null;
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const apply = useRef<HTMLButtonElement>(null);
  const asking = confirming && swap !== null;
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (wasAsking.current) apply.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  const submit = () =>
    dispatch(
      offer.kind === "apply" && offer.job
        ? { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId, params: { jobId: offer.job } }
        : { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId },
    );
  // O passe ativo (2 semanas ou mais) aparece como "ativo"; na última semana a renovação está liberada.
  const owned = reason === "already_owned" || reason === "pass_active" || reason === "rent_paid";
  // O motivo escrito na linha (compra feita e emprego atual têm o texto próprio, mais abaixo).
  const showReason = reason !== null && !owned && !employed;
  const renewable = Boolean(offer.pass) && passWeeksLeft === 1;
  const store = kind === "store";
  const transport = kind === "transport";
  const product = kind === "shop" || store || transport;
  const cost = preview.price;
  const reward = shift ? (preview.money.max > 0 ? preview.money.max : shift.wage * shiftHours) : offer.pay;
  const price = reward ? `+$${reward}` : cost === 0 ? "grátis" : `$${cost}`;
  // O tempo não aparece; só se a ação sai mais rápida pelo sono.
  const saved = preview.sleepSaved;
  const notes = offer.sleeps ? [savingText(sleepLevel(state.player))] : offer.pet ? petOfferChips(offer) : offerNotes(offer);
  const ownPet = Boolean(offer.pet) && state.player.pet.id === offer.pet;
  const luxuryWaiting = offer.unlock === "luxuryBed" && owned && !livesAt("cobertura", state.player.housing);
  const buttonText = owned
    ? offer.rent
      ? "Pago"
      : offer.pet
      ? ownPet
        ? "Adotado"
        : "Um por vez"
      : offer.moves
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
      : offer.pet
        ? "Adotar"
      : store || offer.unlock || transport
        ? "Comprar"
      : offer.moves
        ? "Mudar-se"
        : employed
          ? "Seu emprego"
          : job
            ? "Candidatar-se"
            : offer.label;
  const ownedNote = offer.rent
    ? "Aluguel desta semana pago, sem multa."
    : offer.pet
    ? ownPet
      ? "É o seu pet. Cuide do pet em casa toda semana."
      : "Um pet por vez: você já tem o seu."
    : offer.moves
    ? "Você mora na cobertura."
    : offer.ticket
      ? "Bilhete guardado: vale para a sua próxima viagem de ônibus (um por vez)."
      : offer.pass
        ? `Passe ativo: ${passWeeksLeft} ${passWeeksLeft === 1 ? "semana restante" : "semanas restantes"} (conta nas viradas de semana). Ônibus com tarifa $0.`
        : offer.vehicle
        ? `O carro é seu. ${carTravelBenefit}`
        : luxuryWaiting
          ? "Comprada. Entra em ação quando você morar na cobertura."
          : "Comprada: já é sua.";
  const title = job ? jobListing(job, townLabelOf) : offer.label;
  const reasonText = showReason && reason
    ? kind === "shop" && reason === "no_fridge" ? "Precisa de geladeira." : blockerText(reason, offer, state, townLabelOf)
    : null;
  return (
    <li
      className={`pm-offer${job ? " pm-job" : ""}${product ? " is-product" : ""}${store ? " is-furniture" : ""}${offer.unlock || offer.moves || offer.vehicle || offer.ticket || offer.pass ? " is-upgrade" : ""}${offer.kind === "work" ? " is-income" : ""}`}
      data-action={offer.actionId}
      data-job={offer.job}
      data-blocked={reason ?? undefined}
      data-owned={owned ? "true" : undefined}
      data-preview={open ? "open" : undefined}
      onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setHovered(false)}
    >
      {job && (
        <div className="pm-job-info">
          <div className="pm-job-heading">
            <h6>{job.label}</h6>
            <p id={workplaceId}>{townLabelOf(job.placeId) ?? job.placeId}</p>
          </div>
          <p className="pm-job-pay" id={payId}><strong>{`$${job.wage * shiftHours} por turno`}</strong>{` · $${job.wage}/h`}</p>
          <ul className="pm-job-reqs" aria-label="Requisitos da vaga">
            {visibleRequirements(preview).map((item) => (
              <li key={item.id} data-ok={item.ok}>
                {item.ok && item.need > 0 && "Cumprido: "}
                {item.id === "education" && item.need === 0 ? "Educação sem mínimo" : requirementText(item, offer, state, townLabelOf)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="pm-offer-info sr-only">
        {!job && <h4>{title}</h4>}
        {reasonText && <p className="pm-reason" id={reasonId}>{reasonText}</p>}
        {owned && <p className="pm-owned">{ownedNote}</p>}
        {employed && job && <p className="pm-owned">Este é o seu emprego. Trabalhe {inPlace(job.placeId, townLabelOf)}.</p>}
        <span id={spokenId}>{previewSpoken(preview, offer, state, townLabelOf)}</span>
      </div>
      {asking && swap && (
          <div
            className="pm-confirm"
            role="group"
            aria-label="Confirmar troca de emprego"
            aria-describedby={`pm-swap-${offer.job}`}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              setConfirming(false);
            }}
          >
            <p id={`pm-swap-${offer.job}`}>{swap.warning}</p>
            <div className="pm-confirm-actions">
              <button type="button" className="pm-confirm-go" onClick={() => { setConfirming(false); submit(); }}>Continuar</button>
              <button ref={cancel} type="button" className="pm-confirm-cancel" onClick={() => setConfirming(false)}>Cancelar</button>
            </div>
          </div>
        )}
      <div className="pm-act">
        {/* aria-disabled (e não disabled): o botão segue focável e lido com o motivo; o clique nunca chega às regras. */}
        <button
          ref={apply}
          type="button"
          className="pm-do"
          aria-disabled={reason || asking ? "true" : undefined}
          data-armed={awaitingTap ? "true" : undefined}
          aria-describedby={[job && workplaceId, job && payId, reasonText && reasonId, spokenId].filter(Boolean).join(" ")}
          aria-label={`${awaitingTap ? "Confirmar: " : ""}${offer.label}, ${price}${employed ? ", seu emprego atual" : ""}${owned ? (offer.pet ? (ownPet ? ", é o seu pet" : ", você já tem um pet") : offer.moves ? ", você já mora aqui" : offer.ticket ? ", bilhete já guardado" : offer.pass ? `, passe ativo, ${passWeeksLeft} semanas restantes` : offer.vehicle ? ", já comprado" : ", já comprada") : ""}`}
          onFocus={() => {
            setFocused(true);
            setKeyboardFocus(arm.lastInput() === "keyboard");
          }}
          onBlur={() => {
            setFocused(false);
            setKeyboardFocus(false);
          }}
          onPointerDown={(event) => {
            press.current.fired = false;
            if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
            stopPress();
            press.current.timer = setTimeout(() => {
              press.current.timer = null;
              press.current.fired = true;
              setInfo(true);
            }, LONG_PRESS_MS);
          }}
          onPointerUp={stopPress}
          onPointerLeave={stopPress}
          onPointerCancel={stopPress}
          onContextMenu={(event) => {
            // O toque longo é a prévia, não o menu do sistema.
            if (press.current.timer || press.current.fired) event.preventDefault();
          }}
          onClick={() => {
            // O toque longo já abriu a prévia: o dedo levantado não confirma nada.
            if (press.current.fired) {
              press.current.fired = false;
              return;
            }
            if (asking) return;
            // Indisponível: nunca chega às regras (o motivo já está escrito na linha). No toque, o primeiro toque só mostra
            // a prévia; depois, a recusa responde com som curto e tremor, e a prévia abre com a lista completa.
            if (reason) {
              if (!arm.tap(key)) {
                setInfo(true);
                const rejected: GameEvent = { type: "ActionRejected", player: state.viewer, placeId: offer.placeId, actionId: offer.actionId, reason, ...(offer.job && offer.kind === "apply" ? { jobId: offer.job } : {}) };
                onRefused(rejected);
                feedback.fire({ events: [rejected], player: state.viewer });
              }
              return;
            }
            // Toque de dedo: o primeiro toque só mostra a prévia; o segundo confirma.
            if (arm.tap(key)) return;
            if (info) setInfo(false);
            if (swap) setConfirming(true);
            else submit();
          }}
        >
          {!job && <span className="pm-action-icon" aria-hidden="true"><OfferArt offer={offer} /></span>}
          <span className="pm-action-label">
            <strong>{awaitingTap ? "Confirmar" : job || renewable ? buttonText : offer.label}</strong>
            {!job && <span className="pm-action-price">{owned ? buttonText : price}</span>}
          </span>
        </button>
        <button
          type="button"
          className="pm-info"
          aria-expanded={info}
          aria-controls={info ? previewId : undefined}
          aria-label={`Prévia: ${offer.label}`}
          onClick={() => setInfo(!info)}
        >
          <span aria-hidden="true">i</span>
        </button>
      </div>
      {open &&
        (() => {
          const panel = (
            <div className="pm-preview" data-for={key}>
              <ActionPreview id={previewId} preview={preview} offer={offer} state={state} label={title} labelOf={townLabelOf} />
              <div className="pm-preview-details">
                {!job && <p>{offerBlurb(offer, state.player)}</p>}
                <ul className="pm-chips" aria-label="Custo e efeitos">
                  {saved > 0 && <li className="pm-chip is-saving">o sono encurta</li>}
                  {[...jobLabels(offer, state.player), ...notes].map((label) => <li key={label} className="pm-chip">{label}</li>)}
                </ul>
                {owned && <p className="pm-owned">✓ {ownedNote}</p>}
                {employed && job && <p className="pm-owned">✓ Este é o seu emprego. Trabalhe {inPlace(job.placeId, townLabelOf)}.</p>}
                {renewable && <p className="pm-owned">Passe ativo: última semana de validade. Renovar reinicia a duração para {passWeeks} semanas (nunca soma) e cobra ${cost} de novo.</p>}
              </div>
            </div>
          );
          return slot ? createPortal(panel, slot) : panel;
        })()}
    </li>
  );
}

export interface PlaceMenuProps {
  readonly state: GameView;
  readonly lastLine?: { current: string };
  readonly events: readonly GameEvent[];
  readonly dispatch: (action: Action) => void;
  readonly onClose: () => void;
  /** Botão de encerrar a semana, no rodapé ao lado de “Voltar ao mapa” (ausente = sem ele). */
  readonly endWeek?: ReactNode;
  /** Destinos com a cotação de viagem de cada um (a mesma do mapa); sem eles o menu não oferece “Ir pra lá”. */
  readonly destinations?: readonly Destination[];
  /** Vai até um lugar pelo fluxo normal de viagem (escolha de a pé, ônibus ou carro quando há mais de uma forma). */
  readonly onTravel?: (placeId: string) => void;
  /** O que o relógio mostra agora (a ação ou o destino que está sendo visto); `null` quando nada. */
  readonly preview?: HoursPreview | null;
  /** Aviso da tela (por exemplo “Semana cheia”): aparece no lugar da última jogada. */
  readonly notice?: string;
}

/** Menu do lugar atual: nome, interior (arte ou glifo), ações reais do catálogo e, onde não há ação, visita sem ação. */
export function PlaceMenu({ state, events, dispatch, onClose, destinations = [], onTravel, preview = null, endWeek, lastLine, notice: screenNotice = "" }: PlaceMenuProps) {
  const focus = useModalFocus(state.placeId, onClose, undefined, ".town-place-button");
  const arm = useTouchArm();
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
  const compact = kind === "shop" || kind === "store" || kind === "transport" || kind === "bank";
  const wide = useMedia("(min-width: 761px)");
  const shopWork = kind === "shop" ? ordered.filter((offer) => offer.fridge <= 0) : [];
  const menuBody = useRef<HTMLDivElement>(null);
  const shopWorkList = useRef<HTMLUListElement>(null);
  const [slotNode, setSlotNode] = useState<HTMLElement | null>(null);
  const slot = wide ? slotNode : null;
  const text = venueText(placeId, player);
  const art = artFor(placeId, text.stage);
  const petInScene = art ? petScene(placeId, player) : null;
  const exterior = townArt.get(`lotes/${({ banco: "lote-banco", revenda: "lote-revenda", shopping: "lote-loja-moveis" } as Record<string, string>)[placeId]}`);
  const sceneImg = useRef<HTMLImageElement>(null);
  const notice = placeNotice(state, placeId);
  const closed = closedReason(player, placeId, (index) => state.players[index]?.name ?? `Jogador ${index + 1}`);
  const lives = livesAt(placeId, player.housing);
  const resident = lives && (placeId === "home" || placeId === "cobertura");
  const showFridge = FRIDGE_PLACES.has(placeId);
  const ownsFridge = player.equipment.fridge;
  const bonus = restStatus(player);
  const owned = (Object.keys(player.equipment) as (keyof typeof player.equipment)[]).filter((id) => player.equipment[id]);

  const last = venueResult(events, state.viewer, placeId);
  const seen = useRef(last);
  const priorHome = useRef({ viewer: state.viewer, player });
  const [comparison, setComparison] = useState<HomeComparison | null>(null);
  const closeComparison = useCallback(() => {
    const menu = focus.ref.current;
    if (menu?.querySelector(".pm-home-change")?.contains(document.activeElement)) {
      menu.focus({ preventScroll: true });
    }
    setComparison(null);
  }, [focus.ref]);
  const [dialogue, setDialogue] = useState<{ line: string; reaction: number; result?: ReturnType<typeof actionReaction> }>({ line: "", reaction: 0 });
  const portrait = player.portraitId;
  const jobLevel = careerLevel(player);
  const localLine = useRef("");
  const previous = lastLine ?? localLine;
  function nextLine(situation: Parameters<typeof venueLine>[1]) {
    const line = venueLine(placeId, situation, previous.current);
    previous.current = line;
    return line;
  }
  useEffect(() => preloadStageCharacter(portrait, jobLevel), [portrait, jobLevel]);
  useEffect(() => {
    const line = nextLine("arrival");
    setDialogue((current) => ({ line, reaction: current.reaction }));
  }, [placeId]);

  function reactTo(event: GameEvent) {
    const result = actionReaction(event);
    const line = nextLine(result.situation);
    setDialogue((current) => ({ line, reaction: current.reaction + 1, result }));
  }
  useEffect(() => {
    const prior = priorHome.current;
    priorHome.current = { viewer: state.viewer, player };
    if (prior.viewer !== state.viewer) closeComparison();
    if (last && last !== seen.current) {
      reactTo(last);
      if (prior.viewer === state.viewer && last.type === "ActionDone" && (last.unlocked || last.moved || last.pet)) {
        const change = homeChange(prior.player, player);
        if (change) setComparison(change);
      }
    }
    seen.current = last;
  }, [closeComparison, last, placeId, player, state.viewer]);
  const speaker = speakerAt(placeId);
  // A semana encerrou sozinha (semana cheia) com o menu aberto: o aviso aparece aqui.
  const full = events.some((event) => event.type === "TurnEnded" && event.auto === true && event.player === state.viewer);
  const feedback = screenNotice
    ? screenNotice
    : full
    ? SEMANA_CHEIA
    : last
      ? describeEvent(last, state, townLabelOf)
      : "";
  // Acabou de se candidatar com sucesso: confirma a contratação e leva ao local de trabalho pelo fluxo normal de viagem.
  const hired =
    last?.type === "ActionDone" && last.actionId === "apply_job" && last.player === state.viewer && last.jobId && player.job?.jobId === last.jobId
      ? jobById(last.jobId)
      : undefined;
  const hiredWhere = hired ? hiredText(hired, townLabelOf) : undefined;
  const boughtCar = last?.type === "ActionDone" && last.vehicle === "car";
  const showFeedback = hired || boughtCar || full || screenNotice || (last && "reason" in last);
  const agency = all.some((offer) => offer.kind === "apply");
  const workplace = hired ?? (agency && player.job ? jobById(player.job.jobId) : undefined);
  const trip = workplace ? goThere(destinations.find((destination) => destination.place.id === workplace.placeId)?.trip, townLabelOf(workplace.placeId) ?? workplace.placeId) : null;
  const sections = menuSections(placeId, ordered, player.job?.jobId ?? null);
  // “Ir pra lá” também mostra no relógio a fatia da viagem (mouse, foco ou toque).
  const [goSeen, setGoSeen] = useState(false);
  useHoursTarget("menu:go", (goSeen || arm.armed === "go") && workplace ? { kind: "trip", to: workplace.placeId } : null);

  return (
    <div className="place-scrim" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={focus.ref}
        className="place-menu"
        data-place={placeId}
        data-kind={kind}
        data-job-board={agency || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="place-menu-title"
        tabIndex={-1}
        onKeyDown={(event: KeyboardEvent) => {
          arm.onKeyDown();
          if (comparison && event.key === "Escape") {
            event.stopPropagation();
            closeComparison();
          } else focus.onKeyDown(event);
        }}
        onPointerDown={(event) => {
          arm.onPointerDown(event);
          // Tocar fora dos botões de ação desarma a confirmação pendente.
          if (!(event.target as HTMLElement).closest(".pm-do")) arm.disarm();
        }}
      >
        <header className="pm-head">
          <span className="pm-glyph"><PlaceGlyph id={placeId} size={26} /></span>
          <div className="pm-title">
            <h3 id="place-menu-title">{name}</h3>
            {venue && <p className="pm-tagline">{venue.tagline}</p>}
          </div>
          <SoundToggle className="pm-sound" labelClassName="sr-only" />
          <MusicToggle className="pm-sound" labelClassName="sr-only" />
          <button type="button" className="pm-close" aria-label="Fechar menu" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <NextObjective view={state} />

        <PlaceHud state={state} preview={preview} fridgeMax={showFridge && ownsFridge ? FRIDGE_MAX : undefined} />
        <div className="sr-only" aria-live="polite">{comparison && "Mudança na moradia. Veja o antes e depois."}</div>
        {comparison && <HomeChange comparison={comparison} onClose={closeComparison} />}
        <div className="pm-body" ref={menuBody}>
          <div className="pm-lead">
            <figure className={`pm-art${art ? " has-art" : ""}`} data-stage={text.stage ?? "inicial"}>
              {art ? (
                <>
                  <ArtImage key={art.key} art={art} imgRef={sceneImg} alt={sceneAlt(text.artAlt ?? `Interior: ${name}`, petInScene)} decoding="async" draggable={false} />
                  {petInScene && <PetOverlay pet={petInScene} sceneRef={sceneImg} sceneKey={art.key} />}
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
                  {exterior ? <ArtImage className="pm-exterior" art={exterior} alt={name} draggable={false} /> : <PlaceGlyph id={placeId} size={84} />}
                </div>
              )}
              <p className="pm-speech" data-speaker={speaker ? "attendant" : "stage"} style={speaker ? {
                "--speaker-x": `${speaker[0]}%`, "--speaker-y": `${speaker[1]}%`,
              } as CSSProperties : undefined} aria-live="polite">{dialogue.line}</p>
              <StageCharacter portrait={portrait} jobLevel={jobLevel} mood={dialogue.result?.mood ?? "neutro"} gesture={dialogue.result?.gesture} reaction={dialogue.reaction}
                onSettled={() => setDialogue((current) => current.reaction === dialogue.reaction ? { ...current, result: undefined } : current)} />
            </figure>
          </div>

          <div className="pm-side">
            <div className="pm-actions">
              <p className={`pm-feedback${showFeedback ? "" : " sr-only"}`} role="status">
                {feedback}
                {hired && hiredWhere && (
                  <>
                    {" "}
                    <strong className="pm-hired">{hiredWhere.lead}</strong> {hiredWhere.where}
                  </>
                )}
              </p>
              {workplace && trip && onTravel && (
                <div className="pm-hired-go">
                  <button
                    type="button"
                    className="pm-do pm-go-there"
                    aria-label={hired ? trip.label : `Trabalhar: ${townLabelOf(workplace.placeId) ?? workplace.placeId}. ${trip.label}`}
                    aria-disabled={trip.blocked ? "true" : undefined}
                    data-armed={arm.armed === "go" ? "true" : undefined}
                    onPointerEnter={(event) => event.pointerType === "mouse" && setGoSeen(true)}
                    onPointerLeave={() => setGoSeen(false)}
                    onFocus={() => setGoSeen(true)}
                    onBlur={() => setGoSeen(false)}
                    onClick={() => {
                      if (trip.blocked) return;
                      // Toque de dedo: o primeiro só mostra a prévia da viagem; o segundo vai.
                      if (arm.tap("go")) return;
                      onTravel(workplace.placeId);
                    }}
                  >
                    {hired ? trip.text : `Trabalhar: ${townLabelOf(workplace.placeId) ?? workplace.placeId}`}
                  </button>
                  {trip.blocked && <p className="pm-reason">{trip.blocked}</p>}
                </div>
              )}

              {kind === "bank" ? (
                <>
                  <BankPanel state={state} dispatch={dispatch} />
                  {ordered.length > 0 && (
                    <ul className="pm-offers" aria-label="Outras ações do banco">
                      {ordered.map((offer) => (
                        <OfferCard key={offerKey(offer)} offer={offer} state={state} kind="actions" dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                      ))}
                    </ul>
                  )}
                </>
              ) : agency ? (
                <div className="pm-job-board" role="group" aria-labelledby="pm-job-board-title">
                  <h4 id="pm-job-board-title">Vagas por degrau</h4>
                  {jobLevels.map((level) => {
                    const vacancies = ordered.filter((offer) => offer.kind === "apply" && offer.job && jobById(offer.job)?.level === level);
                    if (vacancies.length === 0) return null;
                    return (
                      <div key={level} className="pm-job-level" role="group" aria-labelledby={`pm-job-level-${level}`}>
                        <h5 id={`pm-job-level-${level}`}>Degrau {level}</h5>
                        <ul className="pm-offers">
                          {vacancies.map((offer) => (
                            <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                  {ordered.some((offer) => offer.kind !== "apply") && (
                    <ul className="pm-offers" aria-label="Outras ações da Agência">
                      {ordered.filter((offer) => offer.kind !== "apply").map((offer) => (
                        <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                      ))}
                    </ul>
                  )}
                </div>
              ) : kind === "visit" ? (
                <p className="pm-visit">
                  <strong>Visita sem ação.</strong> Aqui não há nada para fazer: você só passa por aqui, sem gastar tempo nem dinheiro.
                </p>
              ) : ordered.length === 0 ? null : kind === "shop" ? (
                <>
                  {!wide && shopWork.length > 0 && (
                    <button
                      type="button"
                      className="pm-back"
                      onClick={() => {
                        const body = menuBody.current;
                        const work = shopWorkList.current;
                        if (!body || !work) return;
                        work.querySelector<HTMLButtonElement>(".pm-do")?.focus({ preventScroll: true });
                        body.scrollTop += work.getBoundingClientRect().top - body.getBoundingClientRect().top;
                      }}
                    >
                      Ver opções de trabalho <span aria-hidden="true">↓</span>
                    </button>
                  )}
                  <ul className="pm-offers is-shop" aria-label="Vitrine">
                    {ordered.filter((offer) => offer.fridge > 0).map((offer) => (
                      <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                    ))}
                  </ul>
                  {shopWork.length > 0 && (
                    <ul ref={shopWorkList} className="pm-offers" aria-label="Trabalho">
                      {shopWork.map((offer) => (
                        <OfferCard key={offerKey(offer)} offer={offer} state={state} kind="actions" dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                sections.map((section) => (
                  <div key={section.id} className="pm-section" role="group" aria-labelledby={section.title ? `pm-sec-${section.id}` : undefined}>
                    {section.title && <h4 id={`pm-sec-${section.id}`} className="pm-section-title">{section.title}</h4>}
                    {section.id === "pets" && <p className="pm-pet-notice" role="note">{buyNotice()}</p>}
                    <ul
                      className={`pm-offers${compact ? " is-shop" : ""}`}
                      aria-label={section.title ? undefined : kind === "store" ? "Bens da loja" : kind === "transport" ? "Transporte" : "Ações disponíveis"}
                    >
                      {section.offers.map((offer) => (
                        <OfferCard key={offerKey(offer)} offer={offer} state={state} kind={kind} dispatch={dispatch} arm={arm} onRefused={reactTo} slot={slot} />
                      ))}
                    </ul>
                  </div>
                ))
              )}

              {placeId === prankCounter.placeId && <PrankCounter view={state} dispatch={dispatch} arm={arm} />}
              <details className="pm-place-details">
                <summary>Sobre o local</summary>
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

              {closed && <p className="pm-gate" role="note" data-tone="need" data-closed="true">{closed} Nada se faz aqui nesta semana (comer, dormir, pagar o aluguel e trabalhar no seu emprego seguem liberados).</p>}
              {notice && <p className="pm-gate" role="note" data-tone={resident ? "need" : "info"}>{notice}</p>}

                {kind === "transport" && <dl className="pm-place-assets">
                  <div><dt>Carro</dt><dd>{player.transport.car ? "seu" : "ainda não tem"}</dd></div>
                  <div><dt>Bilhete</dt><dd>{player.transport.ticket ? "guardado" : "nenhum"}</dd></div>
                  <div><dt>Passe</dt><dd>{player.transport.pass > 0 ? `${player.transport.pass} ${player.transport.pass === 1 ? "semana" : "semanas"}` : "nenhum"}</dd></div>
                </dl>}
                {showFridge && <div className="pm-fridge-stat" data-owned={ownsFridge ? "true" : "false"}>
                  <strong>Geladeira</strong> {ownsFridge ? `${player.fridge}/${FRIDGE_MAX}` : "ainda não tem"}
                  {kind === "shop" && ownsFridge && <FridgeDots stock={player.fridge} />}
                </div>}
              </details>
            </div>
            {wide && <div className="pm-preview-slot" ref={setSlotNode} />}
          </div>
        </div>

        <footer className="pm-foot">
          {endWeek}
          <button type="button" className="pm-back" onClick={onClose}>Voltar ao mapa</button>
        </footer>
      </section>
    </div>
  );
}

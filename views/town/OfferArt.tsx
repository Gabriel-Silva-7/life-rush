import { petById } from "../../rules";
import type { Offer } from "../../rules";
import { actionFeedbackKind, feedbackKinds } from "../../viewkit/feedback";
import { FeedbackGlyphArt } from "../feedback/glyphs";
import { BasketIcon, FurnitureIcon, TransportIcon } from "./icons";
import { PetIcon } from "./PetArt";

export function OfferArt({ offer, size = 40 }: { offer: Offer; size?: number }) {
  const pet = offer.pet && petById(offer.pet);
  if (pet) return <PetIcon id={pet.id} size={size} alt="" />;
  if (offer.unlock) return <FurnitureIcon kind={offer.unlock} size={size} />;
  if (offer.ticket || offer.pass || offer.vehicle) {
    return <TransportIcon kind={offer.vehicle ? "car" : offer.pass ? "pass" : "ticket"} size={size} />;
  }
  if (offer.fridge > 0) return <BasketIcon level={offer.fridge >= 8 ? 3 : offer.fridge >= 4 ? 2 : 1} size={size} />;
  const glyph = feedbackKinds[actionFeedbackKind(offer.actionId)].glyph;
  return <FeedbackGlyphArt glyph={glyph === "confetti" ? "spark" : glyph} />;
}

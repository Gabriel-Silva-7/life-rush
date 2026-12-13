import type { GameEvent } from "../../rules";
import { actionFeedbackKind } from "../../viewkit/feedback";
import dialogue from "../../content/venue-dialogue.json";
import type { Mood, StageGesture } from "./StageCharacter";

type Situation = keyof typeof dialogue.lines;
const places: Readonly<Record<string, Partial<Record<Situation, readonly string[]>>>> = dialogue.places;
const speakers: Readonly<Record<string, readonly number[]>> = dialogue.speakers;

export const speakerAt = (placeId: string) => speakers[placeId];

export function venueLine(placeId: string, situation: Situation, previous: string | undefined): string {
  const pool = (places[placeId]?.[situation] ?? dialogue.lines[situation]).filter((line) => line !== previous);
  return pool[Math.floor(Math.random() * pool.length)];
}

export function actionReaction(event: GameEvent): { situation: Situation; mood: Mood; gesture: StageGesture } {
  if ("reason" in event) {
    if (event.reason === "insufficient_hours") return { situation: "time", mood: "cansado", gesture: "yawn" };
    const money = event.reason === "insufficient_money" || event.reason === "insufficient_bank";
    return { situation: money ? "money" : "requirement", mood: "preocupado", gesture: "wince" };
  }
  if (event.type === "PrankSent" && event.blocked) return { situation: "insured", mood: "preocupado", gesture: "wince" };
  const kind = event.type === "ActionDone" ? actionFeedbackKind(event.actionId) : "";
  if (kind === "rest") return { situation: "rest", mood: "cansado", gesture: "yawn" };
  if (kind === "eat") return { situation: "eat", mood: "feliz", gesture: "bite" };
  if (kind === "work") return { situation: "work", mood: "feliz", gesture: "jump" };
  const buy = kind === "buy" || kind === "move" || event.type === "InsuranceBought" || event.type === "PrankSent";
  return { situation: buy ? "buy" : "done", mood: "feliz", gesture: "jump" };
}

export function venueResult(events: readonly GameEvent[], viewer: number, placeId: string): GameEvent | undefined {
  return [...events].reverse().find((event) => {
    if (!("player" in event) || event.player !== viewer) return false;
    switch (event.type) {
      case "ActionDone":
      case "ActionRejected":
        return event.placeId === placeId;
      case "BankDone":
      case "BankRejected":
      case "PrankSent":
      case "PrankRejected":
      case "InsuranceBought":
      case "InsuranceRejected":
        return true;
      case "WalkRejected":
        return event.reason === "insufficient_hours";
      default:
        return false;
    }
  });
}

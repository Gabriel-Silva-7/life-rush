// Texto de apresentação dos pets (balcão, cuidado, placar e carta da vizinha). TS puro, testado. As regras dão os
// números; aqui viram frases.
import { perkActive, petBuy, petBuyNotice, petById, petMoodMax, petPerkMinMood, petPoints, petPointsMax, petText, weeklyPetPoints } from "../rules";
import type { Offer, PetDef, PetId, PetState, PetWeekReport, PlayerState } from "../rules";

/** Nome do balcão de pets dentro da Loja de móveis. */
export const petCounter = petBuy.counter;

/** Aviso da compra (os números que valem hoje). */
export const buyNotice = petBuyNotice;

/** Corações do humor: cheios até o humor, vazios até o máximo (sempre com texto ao lado para leitor de tela). */
export function moodHearts(mood: number): string {
  const full = Math.max(0, Math.min(petMoodMax, mood));
  return "♥".repeat(full) + "♡".repeat(petMoodMax - full);
}

/** Humor em palavras (0 a 3). */
export function moodWord(mood: number): string {
  if (mood >= petMoodMax) return "feliz";
  if (mood === petMoodMax - 1) return "carente";
  if (mood >= 1) return "chateado";
  return "foi embora";
}

/** Nome curto com o emoji (“🐱 Gato”). */
export function petName(id: PetId): string {
  const def = petById(id);
  return def ? `${def.emoji} ${def.label}` : id;
}

/** O selo do pet no placar: “🐱 ♥♥♡”. */
export function petBadge(pet: { readonly id: PetId; readonly mood: number }): string {
  return `${petById(pet.id)?.emoji ?? ""} ${moodHearts(pet.mood)}`.trim();
}

/** Leitura do selo para leitor de tela. */
export function petBadgeLabel(pet: { readonly id: PetId; readonly mood: number }): string {
  return `${petById(pet.id)?.label ?? pet.id}, humor ${pet.mood} de ${petMoodMax}`;
}

/** Linhas do cartão de compra no balcão: preço, ração e perk. */
export function petOfferChips(offer: Offer): readonly string[] {
  const def = petById(offer.pet);
  if (!def) return [];
  return [`ração $${def.food}/semana`, `${def.perkText.replace(/\.$/, "")} · com humor ${petPerkMinMood}+`];
}

/** O cartão do pet do jogador no placar. */
export interface PetCardText {
  readonly id: PetId | null;
  readonly title: string;
  readonly mood: string | null;
  readonly lines: readonly string[];
  readonly points: number;
  readonly maxPoints: number;
}

function perkLine(def: PetDef, pet: Pick<PetState, "id" | "mood">): string {
  return perkActive(pet) ? `Perk ativo: ${def.perkText}` : `Perk parado (só com humor ${petPerkMinMood} ou mais): ${def.perkText}`;
}

export function petCard(player: Pick<PlayerState, "pet">, week: number): PetCardText {
  const pet = player.pet;
  const def = petById(pet.id);
  const points = petPoints(player);
  const total = `Pontos de Pet: ${points} de ${petPointsMax}.`;
  const gone = pet.gone.length > 0 ? `${pet.gone.length === 1 ? "1 pet foi" : `${pet.gone.length} pets foram`} morar com a vizinha.` : null;
  if (!def) {
    const open = week <= petBuy.lastWeek;
    return {
      id: null,
      title: "Sem pet",
      mood: null,
      lines: [
        open ? `Adote um no ${petCounter}, na Loja de móveis, até a semana ${petBuy.lastWeek}. ${buyNotice()}` : `As adoções do ${petCounter} acabaram na semana ${petBuy.lastWeek}.`,
        ...(gone ? [gone] : []),
        total,
      ],
      points,
      maxPoints: petPointsMax,
    };
  }
  const careLine = pet.cared ? "Já cuidado nesta semana." : `Falta cuidar nesta semana: em casa, com $${def.food} de ração. Sem cuidado, o humor cai 1 na virada.`;
  const best = weeklyPetPoints(petMoodMax);
  const worst = weeklyPetPoints(Math.max(0, pet.mood - 1));
  const pts = (count: number) => `${count} ${count === 1 ? "ponto" : "pontos"}`;
  const nextLine = pet.cared
    ? `Nesta virada rende ${pts(best)}.`
    : pet.mood <= 1
      ? "Atenção: sem cuidado nesta semana, o pet vai morar com a vizinha."
      : `Na virada: ${pts(best)} com cuidado, ${pts(worst)} sem.`;
  return {
    id: def.id,
    title: petName(def.id),
    mood: `${moodHearts(pet.mood)} humor ${pet.mood} de ${petMoodMax} (${moodWord(pet.mood)})`,
    lines: [
      careLine,
      nextLine,
      perkLine(def, pet),
      ...(gone ? [gone] : []),
      total,
    ],
    points,
    maxPoints: petPointsMax,
  };
}

/** Linhas do resumo da semana para o pet de um jogador. */
export function petWeekLines(report: PetWeekReport): readonly string[] {
  const name = petName(report.id);
  if (report.left) return [`${name} foi morar com a vizinha: Estresse +${report.leaveStress}.`];
  const perk = Object.entries(report.perk)
    .map(([key, value]) => `${key === "happiness" ? "Felicidade" : key === "health" ? "Saúde" : key === "stress" ? "Estresse" : key} ${value > 0 ? "+" : "−"}${Math.abs(value as number)}`)
    .join(", ");
  const care = report.cared ? "cuidado" : "sem cuidado";
  return [`${name} (${care}): humor ${report.mood} de ${petMoodMax}, +${report.points} ${report.points === 1 ? "ponto" : "pontos"} de Pet${perk ? `; perk: ${perk}` : ""}.`];
}

/** A carta da vizinha (título, texto e o que fica depois). */
export function petLeftCard(report: PetWeekReport): { readonly title: string; readonly body: string; readonly after: string } {
  const def = petById(report.id);
  return {
    title: petText.leftTitle,
    body: petText.leftBody.replace("{name}", def?.label.toLowerCase() ?? report.id).replace("{stress}", String(report.leaveStress)),
    after: petText.leftAfter.replace("{lastWeek}", String(petBuy.lastWeek)),
  };
}

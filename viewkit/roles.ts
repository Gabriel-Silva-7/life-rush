// Texto de apresentação dos papéis (cartão, escolha e placar). TS puro, testado. As regras dão os números; aqui viram
// frases.
import { jobById, pointsFor, roleById, roleUnits, unitsToMax } from "../rules";
import type { PlayerState, RoleDef, RoleId } from "../rules";

/** Estrelas da complexidade (★, ★★, ★★★). */
export const stars = (count: number): string => "★".repeat(Math.max(0, count));

/** Nome do papel para o placar (vazio sem papel). */
export function roleLabel(id: RoleId | null): string {
  return roleById(id)?.label ?? "";
}

/** O cartão de um papel, com o progresso de quem o vê (ou sem progresso, na escolha). */
export interface RoleCardText {
  readonly id: RoleId;
  readonly label: string;
  readonly stars: string;
  /** Leitura das estrelas para leitor de tela. */
  readonly starsLabel: string;
  readonly how: string;
  readonly max: string;
  readonly tip: string;
  readonly rule: string | null;
  /** Progresso atual (ex.: “5 estudos: 15 de 40 pontos.”). */
  readonly progress: string;
  readonly points: number;
  readonly maxPoints: number;
  /** Detalhe do progresso (os turnos por emprego, no papel dos empregos). */
  readonly details: readonly string[];
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function unitsText(def: RoleDef, player: Pick<PlayerState, "role" | "bank">): string {
  if (def.kind === "bank") return `$${Math.max(0, player.bank)} no banco agora`;
  const units = roleUnits(def, player);
  const left = Math.max(0, unitsToMax(def) - units);
  const base = plural(units, def.unit, def.units);
  return left === 0 ? `${base}, teto alcançado` : `${base}, faltam ${left} para o teto`;
}

function detailsOf(def: RoleDef, player: Pick<PlayerState, "role">): readonly string[] {
  if (def.kind !== "jobs") return [];
  const need = def.minShifts ?? 1;
  return Object.entries(player.role.progress.shifts)
    .filter(([, count]) => count > 0)
    .map(([jobId, count]) => `${jobById(jobId)?.label ?? jobId}: ${plural(count, "turno", "turnos")}${count >= need ? " ✓" : ` (faltam ${need - count})`}`);
}

export function roleCard(id: RoleId, player: Pick<PlayerState, "role" | "bank">): RoleCardText {
  const def = roleById(id);
  if (!def) throw new Error(`Papel desconhecido: ${id}`);
  const points = pointsFor(def, player);
  return {
    id,
    label: def.label,
    stars: stars(def.stars),
    starsLabel: `${def.stars} ${def.stars === 1 ? "estrela" : "estrelas"} de complexidade`,
    how: def.how,
    max: `Teto: ${def.max} pontos.`,
    tip: def.tip,
    rule: def.rule ?? null,
    progress: `${unitsText(def, player)}: ${points} de ${def.max} pontos.`,
    points,
    maxPoints: def.max,
    details: detailsOf(def, player),
  };
}

/** Texto do cartão quando a partida começou sem papéis (jogo salvo de antes dos papéis). */
export const noRoleText = "Esta partida começou sem papéis: a categoria Papel vale 0 para todos.";

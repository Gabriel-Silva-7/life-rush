// Seção do relatório de bots sobre as respostas aos eventos da semana: a fatia de cada opção, no geral e por
// estratégia, e o quanto os sorteios deram certo. Só para medir; não faz parte do jogo. Determinístico: as mesmas
// partidas geram o mesmo texto.
import { eventDefs } from "../rules";
import { AVAILABLE } from "./bot-strategies";
import type { GameRecord } from "./dominance-report";

/** Faixa saudável da fatia de uma opção no geral: fora dela, a opção vira alerta. */
export const EVENT_SHARE = { min: 0.05, max: 0.8 } as const;

export interface EventOptionRow {
  readonly label: string;
  /** Vezes escolhida e fatia entre as respostas ao evento. */
  readonly picks: number;
  readonly share: number;
  /** Fatia por estratégia (`null` quando a estratégia não respondeu ao evento). */
  readonly byStrategy: Readonly<Record<string, number | null>>;
  /** Numa opção com sorteio: fração das escolhas que deram certo. */
  readonly lucky: number | null;
}

export interface EventRow {
  readonly id: string;
  readonly label: string;
  readonly answers: number;
  readonly options: readonly EventOptionRow[];
}

export interface EventsAnalysis {
  readonly events: readonly EventRow[];
  /** Opções com fatia fora de `EVENT_SHARE` (só eventos com mais de uma opção e alguma resposta). */
  readonly alerts: readonly string[];
}

export function analyzeEvents(records: readonly GameRecord[]): EventsAnalysis {
  const players = records.flatMap((game) => game.players);
  const events = eventDefs
    .filter((event) => event.options.length > 1)
    .map((event): EventRow => {
      const picks = players.flatMap((player) => player.choices.filter((pick) => pick.eventId === event.id).map((pick) => ({ ...pick, strategy: player.strategy })));
      return {
        id: event.id,
        label: event.label,
        answers: picks.length,
        options: event.options.map((option, index): EventOptionRow => {
          const mine = picks.filter((pick) => pick.optionIndex === index);
          const byStrategy: Record<string, number | null> = {};
          for (const strategy of AVAILABLE) {
            const answered = picks.filter((pick) => pick.strategy === strategy.id);
            byStrategy[strategy.id] = answered.length === 0 ? null : answered.filter((pick) => pick.optionIndex === index).length / answered.length;
          }
          const drawn = mine.filter((pick) => pick.lucky !== undefined);
          return {
            label: option.label,
            picks: mine.length,
            share: picks.length === 0 ? 0 : mine.length / picks.length,
            byStrategy,
            lucky: option.risk ? (drawn.length === 0 ? 0 : drawn.filter((pick) => pick.lucky).length / drawn.length) : null,
          };
        }),
      };
    });
  const alerts = events.flatMap((event) =>
    event.answers === 0
      ? []
      : event.options.filter((option) => option.share < EVENT_SHARE.min || option.share > EVENT_SHARE.max).map((option) => `${event.label} › ${option.label}: ${pct(option.share)}`),
  );
  return { events, alerts };
}

const pct = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;

export function renderEvents(analysis: EventsAnalysis): string {
  const strategies = AVAILABLE.map((strategy) => strategy.id);
  const lines = [
    "## Eventos da semana",
    "",
    `Fatia de cada opção entre as respostas ao evento, no geral e por estratégia. Faixa saudável no geral: de ${pct(EVENT_SHARE.min)} a ${pct(EVENT_SHARE.max)}.`,
    "",
    `| Evento | Opção | Respostas | Geral | ${AVAILABLE.map((strategy) => strategy.label).join(" | ")} | Deu certo |`,
    `|---|---|---:|---:|${strategies.map(() => "---:").join("|")}|---:|`,
  ];
  for (const event of analysis.events) {
    for (const option of event.options) {
      const cells = strategies.map((id) => (option.byStrategy[id] === null ? "—" : pct(option.byStrategy[id]!)));
      lines.push(`| ${event.label} | ${option.label} | ${option.picks} | ${pct(option.share)} | ${cells.join(" | ")} | ${option.lucky === null ? "—" : pct(option.lucky)} |`);
    }
  }
  lines.push("", analysis.alerts.length ? `Fora da faixa: ${analysis.alerts.join("; ")}.` : "Nenhuma opção fora da faixa.", "");
  return lines.join("\n");
}

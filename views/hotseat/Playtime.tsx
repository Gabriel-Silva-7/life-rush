import { playtimeFor } from "../../viewkit/playtime";

export function Playtime({ weeks, humans, records, onClear }: {
  weeks: number;
  humans: number;
  records: readonly number[];
  onClear: () => void;
}) {
  return (
    <details className="hs-playtime">
      <summary>Tempo de jogo</summary>
      <p className="fl-small">Para esta partida, cerca de {playtimeFor(weeks, humans, records)}.</p>
      <p className="fl-small">
        {records.length
          ? `${records.length} ${records.length === 1 ? "turno medido" : "turnos medidos"} neste aparelho.`
          : "Jogue para medir o tempo neste aparelho."}
      </p>
      {records.length > 0 && <button type="button" className="pm-back" onClick={onClear}>Limpar medições</button>}
    </details>
  );
}

import { useEffect, useId, useState } from "react";
import "./first-week-guide.css";

const storageKey = "life-rush:first-week-guide";
const tips = [
  "Toque em um lugar do mapa para ir até lá. Confirme se aparecer a opção.",
  "Ações gastam tempo da semana. Confira a barra antes de agir.",
  "Faça 3 refeições e reserve um tempo para lazer nesta semana.",
  "Quando terminar suas ações, use Encerrar para passar a vez.",
] as const;

let seenWithoutStorage = 0;

function readSeen(): number {
  try {
    const seen = Number(window.localStorage.getItem(storageKey));
    return Number.isInteger(seen) && seen >= 0 && seen <= tips.length ? seen : 0;
  } catch {
    return seenWithoutStorage;
  }
}

export function FirstWeekGuide({ onFinish }: { onFinish: () => void }) {
  const [seen, setSeen] = useState(readSeen);
  const [ready, setReady] = useState(false);
  const description = useId();
  useEffect(() => setReady(true), []);

  const tip = tips[seen];
  if (!tip) return null;

  function acknowledge() {
    const next = Math.min(tips.length, Math.max(seen + 1, readSeen()));
    try {
      window.localStorage.setItem(storageKey, String(next));
    } catch {
      seenWithoutStorage = next;
    }
    if (next === tips.length) onFinish();
    setSeen(next);
  }

  return (
    <aside className="first-week-guide" aria-label="Guia da primeira semana">
      <p id={description} role="status" aria-atomic="true">{ready && tip}</p>
      <button type="button" aria-label="Entendi a dica" aria-describedby={description} onClick={acknowledge}>Entendi</button>
    </aside>
  );
}

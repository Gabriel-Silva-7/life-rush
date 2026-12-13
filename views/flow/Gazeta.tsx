import { effectTextOf, headlineById } from "../../rules";
import "./gazeta.css";

// A Gazeta do Corre: o jornal da cidade. Só apresentação: lê o id da manchete da projeção (`GameView.news`,
// `WeekSummary.news`) e o texto do conteúdo. Arte em SVG/CSS.

export const GAZETTE_NAME = "A Gazeta do Corre";

/** Jornal dobrado (ícone). */
export function NewsGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg className="gz-glyph" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 5.5h13.5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="#fffdf6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M17.5 9h2.5v9.5a2 2 0 0 1-2 2h-2.5" fill="#efe6cf" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M7 9h7.5M7 12.5h3M7 15.5h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="11.5" y="11.5" width="3.5" height="5" rx="0.6" fill="currentColor" />
    </svg>
  );
}

/** Cabeçalho do jornal: nome e a linha da edição. */
function Masthead({ edition }: { edition: string }) {
  return (
    <header className="gz-masthead">
      <p className="gz-name"><NewsGlyph size={20} /> {GAZETTE_NAME}</p>
      <p className="gz-edition">{edition}</p>
    </header>
  );
}

/** Cartão da manchete no começo da semana: nome do jornal, manchete, texto curto e o que muda para todos. */
export function NewsCard({ news, week, compact = false }: { news: string | null; week: number; compact?: boolean }) {
  const headline = headlineById(news);
  if (!headline) return null;
  return (
    <article className="gz-card" data-news={headline.id} aria-label={compact ? headline.headline : undefined} aria-labelledby={compact ? undefined : `gz-title-${headline.id}`}>
      {!compact && <>
        <Masthead edition={`Edição da semana ${week} · leitura grátis`} />
        <h4 id={`gz-title-${headline.id}`} className="gz-headline">{headline.headline}</h4>
      </>}
      <p className="gz-text">{headline.text}</p>
      <p className="gz-effect"><strong>Vale para todos:</strong> {effectTextOf(headline)}</p>
    </article>
  );
}

/** Aviso do fim da semana da manchete: a regra volta ao normal. */
export function NewsBackToNormal({ news, week }: { news: string | null; week: number }) {
  const headline = headlineById(news);
  if (!headline) return null;
  return (
    <aside className="gz-card is-normal" data-news-ended={headline.id} aria-label={`${GAZETTE_NAME}: voltou ao normal`}>
      <Masthead edition={`Fim da semana ${week}`} />
      <p className="gz-headline is-small">Voltou ao normal</p>
      <p className="gz-text">“{headline.headline}” ficou para trás: a regra da semana deixou de valer e a cidade segue como sempre.</p>
    </aside>
  );
}

/** Selo pequeno do HUD enquanto a manchete vale. */
export function NewsBadge({ news }: { news: string | null }) {
  const headline = headlineById(news);
  if (!headline) return null;
  const effect = effectTextOf(headline);
  return (
    <div className="ts-news">
      <dt className="sr-only">Jornal</dt>
      <dd data-news={headline.id} title={`${headline.headline}: ${effect}`} aria-label={`${GAZETTE_NAME}: ${headline.headline}. ${effect}`}>
        <NewsGlyph size={15} />
        <span className="ts-news-text" aria-hidden="true">{headline.headline}</span>
      </dd>
    </div>
  );
}

import sprite from "../../../src/assets/town/ui/ui-sprite.svg?raw";

// Ícones do HUD (24×24, traço tinta): o sprite entra uma vez na página e cada ícone o referencia por `<use>`.

export type HudIconName =
  | "saude" | "educacao" | "felicidade" | "estresse" | "carreira" | "dinheiro" | "banco" | "divida" | "refeicao" | "lazer"
  | "geladeira" | "local" | "destinos" | "placar" | "salvar" | "som" | "som-mudo" | "menu" | "semana" | "fechar" | "alerta"
  | "bot" | "olho" | "moradia" | "info";

/** O sprite, escondido. Montar uma vez por tela que usa `HudIcon`. */
export function HudSprite() {
  return <div className="hud-sprite" aria-hidden="true" hidden dangerouslySetInnerHTML={{ __html: sprite }} />;
}

export function HudIcon({ name, size = 20, className }: { name: HudIconName; size?: number; className?: string }) {
  return (
    <svg className={`hud-icon${className ? ` ${className}` : ""}`} data-icon={name} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <use href={`#i-${name}`} />
    </svg>
  );
}

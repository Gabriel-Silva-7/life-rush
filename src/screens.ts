import { lazy } from "react";
import type { ComponentType } from "react";
import { lazyScreen } from "../views/load/Load";
import { pageIdle, preloadable, warmModules, whenIdle } from "../viewkit/preload";
import type { Preloadable } from "../viewkit/preload";
import type { StageComponent } from "./Prototype";
import type { PlayProps } from "./Play";
import type { OnlineProps } from "../views/online/Online";
import type { ReplayProps } from "../views/replay/Replay";

// Telas que ficam fora do pacote inicial. O menu só precisa do próprio menu; a partida, o online e o replay chegam
// depois, pedidos em segundo plano assim que o menu está na tela (ou na hora, se o jogador for mais rápido que a rede).

const playModule = preloadable(() => import("./Play").then((m) => m.Play as ComponentType<PlayProps>));
const onlineModule = preloadable(() => import("../views/online/Online").then((m) => m.Online as ComponentType<OnlineProps>));
const replayModule = preloadable(() => import("../views/replay/Replay").then((m) => m.Replay as ComponentType<ReplayProps>));
const botTurnsModule = preloadable(() => import("../views/replay/BotTurns").then((m) => m.BotTurns));
const townModule = preloadable(() => import("../views/town/TownView").then((m) => m.default as StageComponent));
const townWarm = preloadable(() => import("../views/town/warm"));

export const Play = lazyScreen(playModule, "Play");
export const Online = lazyScreen(onlineModule, "Online");
export const BotTurns = lazyScreen(botTurnsModule, "BotTurns");
export const Replay = lazyScreen(replayModule, "Replay");

// A cidade aprovada é a vista padrão (URL sem ?view). As outras só entram no bundle quando escolhidas:
// ?view=a, ?view=c; ?view=null (ou nome desconhecido) abre a vista de lista.
export const stages = new Map<string, StageComponent>([
  ["cidade", lazyScreen(townModule, "TownView")],
  ["a", lazy(() => import("../views/a/AView"))],
  ["c", lazy(() => import("../views/c/CView"))],
]);

/** Código da partida na vista dada: a cidade (padrão) traz junto o palco; as vistas de teste carregam na hora. */
function gameModules(viewName: string): Preloadable<unknown>[] {
  return viewName === "cidade" ? [playModule, townModule] : [playModule];
}

/** Pede o código da partida quando a página estiver ociosa. Devolve o cancelamento. */
export function warmGameCode(viewName: string): () => void {
  const host = pageIdle();
  if (!host) return () => {};
  return whenIdle(() => void warmModules(gameModules(viewName)), host);
}

/**
 * Adianta a primeira tela da cidade (mapa e lotes, no 1×) quando a página estiver ociosa. Só na vista da cidade e fora
 * da economia de dados; uma falha só deixa a arte para a própria cidade pedir.
 */
export function warmCityArt(viewName: string): () => void {
  const host = pageIdle();
  if (!host || viewName !== "cidade") return () => {};
  return whenIdle(() => {
    void townWarm.load().then((m) => m.warmTownArt(), () => {});
  }, host);
}

/** Pede o online em segundo plano (só quando a build tem o online). */
export function warmOnline(): () => void {
  const host = pageIdle();
  if (!host) return () => {};
  return whenIdle(() => void warmModules([onlineModule]), host);
}

/** Para testes: espera o código de todas as telas sob demanda chegar, para que desenhem sem suspender. */
export function loadAllScreens(): Promise<boolean[]> {
  return warmModules([playModule, onlineModule, replayModule, botTurnsModule, townModule]);
}

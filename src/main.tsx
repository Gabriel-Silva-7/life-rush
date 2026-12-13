import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { accountsFromEnv } from "../viewkit/account";
import { browserLiveDeps, liveFromEnv, searchWithRoom } from "../viewkit/live";
import { browserSaveStorage, createSaveStore } from "../viewkit/save";
import { browserSoundDeps, createSoundEngine, SoundProvider } from "../viewkit/sound";
import { probeAvif } from "../viewkit/preload";
import { App } from "./App";
import "./style.css";

/** `?seed=N` repete a mesma partida (mesmo clima, eventos e bots); sem ele, cada abertura sorteia uma semente nova. */
function initialSeed(search: string): number {
  const param = new URLSearchParams(search).get("seed");
  if (param !== null && /^\d+$/.test(param)) return Number(param) >>> 0;
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

// Formato da arte solta da cidade (AVIF ou WebP): a sondagem leva milissegundos e termina bem antes do mapa abrir.
void probeAvif();

// Som ligado por padrão; a escolha do jogador fica no navegador (vj26.sound). Nada toca antes de um gesto na aba.
const sound = createSoundEngine(browserSoundDeps());

// Salvamento local da partida (uma só, neste aparelho): chave vj26.save, separada da preferência de som.
const saves = createSaveStore(browserSaveStorage);

// Conta opcional. Só existe se o build define VITE_API_URL; sem ela o jogo é 100% convidado (sem botão Conta, sem rede).
// Com ela, o jogo segue funcionando se a API cair: só aparece "contas indisponíveis".
const accounts = accountsFromEnv(import.meta.env.VITE_API_URL);
let cleanSearch = window.location.search;
if (accounts) {
  cleanSearch = accounts.handleUrl(window.location.search);
  if (cleanSearch !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${cleanSearch}${window.location.hash}`);
  void accounts.init();
}

// Online ao vivo ("Convidar amigos"): só com VITE_API_URL e VITE_LIVE=1 no build. Sem as duas, o botão nem aparece.
const live = liveFromEnv(import.meta.env.VITE_API_URL, import.meta.env.VITE_LIVE, browserLiveDeps(searchWithRoom));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoundProvider engine={sound}>
      <App search={cleanSearch} seed={initialSeed(cleanSearch)} withSetup withMenu saves={saves} accounts={accounts ?? undefined} live={live ?? undefined} />
    </SoundProvider>
  </StrictMode>,
);

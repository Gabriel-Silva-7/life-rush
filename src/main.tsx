import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { browserSaveStorage, createSaveStore } from "../viewkit/save";
import { browserSoundDeps, createSoundEngine, SoundProvider } from "../viewkit/sound";
import { App } from "./App";
import "./style.css";

/** `?seed=N` repete a mesma partida (mesmo clima, eventos e bots); sem ele, cada abertura sorteia uma semente nova. */
function initialSeed(search: string): number {
  const param = new URLSearchParams(search).get("seed");
  if (param !== null && /^\d+$/.test(param)) return Number(param) >>> 0;
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

// Som desligado por padrão; a escolha do jogador fica no navegador (vj26.sound). Nada toca antes de um gesto na aba.
const sound = createSoundEngine(browserSoundDeps());

// Salvamento local da partida (uma só, neste aparelho): chave vj26.save, separada da preferência de som.
const saves = createSaveStore(browserSaveStorage);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoundProvider engine={sound}>
      <App search={window.location.search} seed={initialSeed(window.location.search)} withSetup saves={saves} />
    </SoundProvider>
  </StrictMode>,
);

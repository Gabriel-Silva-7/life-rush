import { expect, it } from "vitest";
import golden from "./fixtures/duration-12w.json";
import { quartet, seedAt, simulate } from "./sim";

async function referenceGames() {
  const games = [];
  for (let i = 0; i < 18; i++) {
    const seed = seedAt(i);
    const trace: string[] = [];
    const { final } = simulate(seed, quartet(i), {
      onStep(before, result) {
        trace.push(JSON.stringify([before, result]));
      },
    });
    trace.push(JSON.stringify(final));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trace.join("")));
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    games.push({ seed, sha256, winner: final.result?.winner });
  }
  return games;
}

it("preserva o estado e os eventos de cada passo das partidas de 12 semanas", async () => {
  expect(await referenceGames()).toEqual(golden);
}, 120_000);

// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../content/art.json";
import petArt from "../content/pet-art.json";
import venues from "../content/venues.json";
import { petById, petIds, viewFor } from "../rules";
import type { GameState, PetId, PetState, PlayerState } from "../rules";
import { missingDense } from "../viewkit/art";
import { fittedRect, petIconArt, petPose, petRect, petScene, sceneAlt } from "../viewkit/petArt";
import { townArt } from "../views/town/ArtPicture";
import { artFor } from "../views/town/ArtPicture";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, fresh } from "./helpers";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

const SCENES: Record<string, string> = {
  fastfood: "Na Lanchonete, uma cliente espera junto ao balcão enquanto o cozinheiro prepara o pedido na chapa.",
  centro_cultural: "Um visitante observa a escultura de duas ondas enquanto uma artista pendura uma gravura de barcos.",
  academia: "Uma mulher levanta halteres ao lado do instrutor, perto da janela voltada para o mar.",
  cinema: "Duas pessoas dividem pipoca diante da tela que mostra um veleiro ao luar.",
  clinica: "Na recepção da Clínica, uma profissional de saúde conversa com uma senhora sentada perto do consultório.",
  padaria: "O padeiro leva uma fornada de pães franceses ao forno de tijolos com uma pá de madeira.",
  cafe: "A barista passa café em um coador de pano enquanto um cliente lê perto da janela.",
  barbearia: "O barbeiro penteia os cachos de um cliente sentado na cadeira vermelha ao lado do espelho redondo.",
  floricultura: "A florista amarra um buquê de helicônias e margaridas com uma fita amarela.",
  livraria: "Uma leitora folheia um atlas ao lado do carrinho de livros, enquanto o livreiro arruma a estante.",
  lavanderia: "Um homem dobra uma toalha amarela junto à fileira de máquinas cheias de peças coloridas.",
};

// A tabela de posições da arte: casa (x, y), cobertura (x, y) e escala.
const TABLE: Record<PetId, { home: [number, number]; cobertura: [number, number]; scale: number; feliz: string; triste: string }> = {
  gato: { home: [0.41, 0.78], cobertura: [0.41, 0.885], scale: 0.112, feliz: "Gato rajado ergue a cauda.", triste: "Gato rajado abaixa as orelhas e enrola a cauda." },
  cachorro: { home: [0.45, 0.81], cobertura: [0.4, 0.89], scale: 0.125, feliz: "Cachorro caramelo olha para cima, de boca aberta.", triste: "Cachorro caramelo baixa o focinho e as orelhas." },
  calopsita: { home: [0.35, 0.76], cobertura: [0.42, 0.87], scale: 0.07, feliz: "Calopsita cinza de face amarela levanta a crista.", triste: "Calopsita inclina a cabeça, com a crista para trás." },
  tartaruga: { home: [0.39, 0.84], cobertura: [0.41, 0.885], scale: 0.075, feliz: "Tartaruga estica o pescoço para cima.", triste: "Tartaruga recolhe a cabeça sob o casco." },
};

const pet = (fields: Partial<PetState> = {}): PetState => ({ id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [], ...fields });

function game(placeId: string, fields: Partial<PlayerState> = {}): GameState {
  const base = fresh(1);
  return at({ ...base, week: 3 }, placeId, { cash: 400, ...fields });
}

/** Jogador morando na cobertura. */
function penthouse(placeId: string, fields: Partial<PlayerState> = {}): GameState {
  const base = game(placeId);
  const player = base.players[0];
  return at(base, placeId, { housing: { ...player.housing, tier: "nice" }, ...fields });
}

const playerOf = (state: GameState) => viewFor(state, 0).player;

function menu(state: GameState) {
  render(<PlaceMenu state={viewFor(state, 0)} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}

describe("interiores das etapas 2 e 3", () => {
  for (const [id, alt] of Object.entries(SCENES)) {
    it(`${id}: artFor devolve a ilustração nova (1× e 2×, AVIF e WebP) e o menu a mostra com o texto alternativo`, () => {
      const set = artFor(id, null);
      expect(set).toBe(townArt.get(`interior/${id}`));
      expect(set?.x1.avif && set.x1.webp, id).toBeTruthy();
      expect(set?.x2?.avif && set.x2.webp, id).toBeTruthy();
      expect(manifest.dense).toContain(`interior/${id}`);
      expect((venues.places as Record<string, { artAlt?: string }>)[id].artAlt).toBe(alt);

      const dialog = menu(game(id));
      expect(dialog.querySelector(".pm-art")?.classList.contains("has-art")).toBe(true);
      expect(dialog.querySelector(".art-picture")?.getAttribute("data-art")).toBe(`interior/${id}`);
      expect(within(dialog).getByRole("img", { name: alt }).tagName).toBe("IMG");
      expect(dialog.querySelector(".pm-pet")).toBeNull();
    });
  }
});

describe("pet na moradia: regra de quando e como aparece", () => {
  it("só aparece com pet, na moradia em que o jogador mora", () => {
    expect(petScene("home", playerOf(game("home")))).toBeNull();
    const cat = { pet: pet({ id: "gato", mood: 3, boughtWeek: 2 }) };
    expect(petScene("home", playerOf(game("home", cat)))?.id).toBe("gato");
    expect(petScene("cobertura", playerOf(game("cobertura", cat)))).toBeNull();
    expect(petScene("cobertura", playerOf(penthouse("cobertura", cat)))?.id).toBe("gato");
    expect(petScene("home", playerOf(penthouse("home", cat)))).toBeNull();
    expect(petScene("parque", playerOf(game("parque", cat)))).toBeNull();
    const homeless = game("home", cat);
    const evicted = at(homeless, "home", { housing: { ...homeless.players[0].housing, homeless: true } });
    expect(petScene("home", playerOf(evicted))).toBeNull();
  });

  it("pose pelo humor: feliz com o perk ativo (humor 2 ou 3), triste abaixo disso", () => {
    expect(petPose(pet({ id: "gato", mood: 3 }))).toBe("feliz");
    expect(petPose(pet({ id: "gato", mood: 2 }))).toBe("feliz");
    expect(petPose(pet({ id: "gato", mood: 1 }))).toBe("triste");
    const sad = petScene("home", playerOf(game("home", { pet: pet({ id: "cachorro", mood: 1, boughtWeek: 2 }) })))!;
    expect(sad.pose).toBe("triste");
    expect(sad.art).toBe("pets/pet-cachorro--triste");
  });

  for (const id of petIds) {
    it(`${id}: posição, escala e texto alternativo seguem a tabela, na casa e na cobertura`, () => {
      const row = TABLE[id];
      const fields = { pet: pet({ id, mood: 3, boughtWeek: 2 }) };
      const home = petScene("home", playerOf(game("home", fields)))!;
      expect(home.spot).toEqual({ x: row.home[0], y: row.home[1], scale: row.scale });
      expect(home.alt).toBe(row.feliz);
      const top = petScene("cobertura", playerOf(penthouse("cobertura", { pet: pet({ id, mood: 1, boughtWeek: 2 }) })))!;
      expect(top.spot).toEqual({ x: row.cobertura[0], y: row.cobertura[1], scale: row.scale });
      expect(top.alt).toBe(row.triste);
      expect(sceneAlt("Cena.", home)).toBe(`Cena. ${row.feliz}`);
    });
  }

  it("quadro do pet: centro inferior no ponto (x, y) e largura = escala × largura da cena", () => {
    const rect = petRect({ left: 0, top: 0, width: 800, height: 450 }, { x: 0.41, y: 0.78, scale: 0.112 });
    expect(rect.width).toBeCloseTo(89.6);
    expect(rect.height).toBeCloseTo(89.6);
    expect(rect.left + rect.width / 2).toBeCloseTo(0.41 * 800);
    expect(rect.top + rect.height).toBeCloseTo(0.78 * 450);
  });

  it("retângulo real da imagem: contain com margem e cover com corte", () => {
    const natural = { width: 1600, height: 900 };
    const contain = fittedRect({ left: 0, top: 0, width: 1000, height: 450 }, natural, "contain");
    expect(contain).toEqual({ left: 100, top: 0, width: 800, height: 450 });
    const cover = fittedRect({ left: 0, top: 0, width: 800, height: 600 }, natural, "cover");
    expect(cover.height).toBe(600);
    expect(cover.width).toBeCloseTo(1066.67, 1);
    expect(cover.left).toBeCloseTo(-133.33, 1);
    expect(fittedRect({ left: 5, top: 6, width: 10, height: 10 }, natural, "fill")).toEqual({ left: 5, top: 6, width: 10, height: 10 });
  });
});

describe("pet na moradia: na tela", () => {
  /** Medidas de layout que o jsdom não calcula. */
  function layout(dialog: HTMLElement, figure: DOMRect, img: DOMRect, natural: { width: number; height: number }) {
    const scene = dialog.querySelector<HTMLImageElement>(".pm-art .art-picture img")!;
    const holder = dialog.querySelector<HTMLElement>(".pm-art")!;
    holder.getBoundingClientRect = () => figure;
    scene.getBoundingClientRect = () => img;
    scene.style.objectFit = "contain";
    Object.defineProperty(scene, "naturalWidth", { configurable: true, get: () => natural.width });
    Object.defineProperty(scene, "naturalHeight", { configurable: true, get: () => natural.height });
    act(() => {
      scene.dispatchEvent(new Event("load"));
    });
    return scene;
  }

  const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) }) as DOMRect;

  it("desenha o gato feliz por cima da casa, no retângulo real da imagem (com margem), e soma o texto alternativo", () => {
    const dialog = menu(game("home", { pet: pet({ id: "gato", mood: 3, boughtWeek: 2 }) }));
    const overlay = dialog.querySelector<HTMLElement>(".pm-art .pm-pet")!;
    expect(overlay.dataset.pet).toBe("gato");
    expect(overlay.dataset.pose).toBe("feliz");
    expect(overlay.style.visibility).toBe("hidden");

    // Contêiner de 1000×450 com a imagem 16:9 em contain: sobra margem de 100 px de cada lado.
    const scene = layout(dialog, box(10, 20, 1000, 450), box(10, 20, 1000, 450), { width: 1600, height: 900 });
    const size = 0.112 * 800;
    expect(parseFloat(overlay.style.width)).toBeCloseTo(size);
    expect(parseFloat(overlay.style.height)).toBeCloseTo(size);
    expect(parseFloat(overlay.style.left)).toBeCloseTo(100 + 0.41 * 800 - size / 2);
    expect(parseFloat(overlay.style.top)).toBeCloseTo(0.78 * 450 - size);
    expect(scene.getAttribute("alt")).toBe(`${venues.places.home.artAlt} Gato rajado ergue a cauda.`);

    // A imagem do pet é decorativa e vem em 1×/2×, AVIF com WebP de reserva.
    const set = townArt.get("pets/pet-gato--feliz")!;
    const img = overlay.querySelector("img")!;
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("src")).toBe(set.x1.webp);
    expect(img.getAttribute("srcset")).toBe(`${set.x1.webp} 1x, ${set.x2!.webp} 2x`);
    expect(overlay.querySelector('source[type="image/avif"]')?.getAttribute("srcset")).toBe(`${set.x1.avif} 1x, ${set.x2!.avif} 2x`);
  });

  it("cobertura usa os números dela e a pose triste com o humor baixo", () => {
    const dialog = menu(penthouse("cobertura", { pet: pet({ id: "tartaruga", mood: 1, boughtWeek: 2 }) }));
    const overlay = dialog.querySelector<HTMLElement>(".pm-art .pm-pet")!;
    expect(overlay.dataset.pose).toBe("triste");
    expect(overlay.dataset.art).toBe("pets/pet-tartaruga--triste");
    const scene = layout(dialog, box(0, 0, 832, 468), box(0, 0, 832, 468), { width: 832, height: 468 });
    const size = 0.075 * 832;
    expect(parseFloat(overlay.style.left)).toBeCloseTo(0.41 * 832 - size / 2);
    expect(parseFloat(overlay.style.top)).toBeCloseTo(0.885 * 468 - size);
    expect(scene.getAttribute("alt")).toMatch(/ Tartaruga recolhe a cabeça sob o casco\.$/);
  });

  it("sem pet, ou visitando a moradia em que não mora, não há pet na cena", () => {
    expect(menu(game("home")).querySelector(".pm-pet")).toBeNull();
    cleanup();
    expect(menu(game("cobertura", { pet: pet({ id: "gato", mood: 3, boughtWeek: 2 }) })).querySelector(".pm-pet")).toBeNull();
    cleanup();
    expect(menu(penthouse("home", { pet: pet({ id: "gato", mood: 3, boughtWeek: 2 }) })).querySelector(".pm-pet")).toBeNull();
  });
});

describe("ícones dos pets", () => {
  it("o balcão de adoção mostra o ícone de cada pet em um botão com o nome e o preço", () => {
    const dialog = menu(game("shopping"));
    for (const id of petIds) {
      const card = dialog.querySelector<HTMLElement>(`.pm-offer[data-action="buy_pet_${id}"]`)!;
      const icon = card.querySelector<HTMLImageElement>(".pm-action-icon img")!;
      const set = townArt.get(petIconArt(id))!;
      expect(icon.getAttribute("src")).toBe(set.x1.webp);
      expect(icon.getAttribute("srcset")).toBe(`${set.x1.webp} 1x, ${set.x2!.webp} 2x`);
      const pet = petById(id)!;
      expect(within(card).getByRole("button", { name: `${pet.label}, $${pet.price}` })).toBeTruthy();
      expect(icon.getAttribute("alt")).toBe("");
    }
  });
});

describe("arte referenciada existe", () => {
  it("cada pet tem as duas poses e o ícone em 1× e 2×, AVIF e WebP", () => {
    for (const id of petIds) {
      for (const key of [`pets/pet-${id}--feliz`, `pets/pet-${id}--triste`, petIconArt(id)]) {
        const set = townArt.get(key);
        expect(set?.x1.avif && set.x1.webp, key).toBeTruthy();
        expect(set?.x2?.avif && set.x2.webp, key).toBeTruthy();
        expect(manifest.dense, key).toContain(key);
      }
    }
  });

  it("o conteúdo dos pets na cena cobre os quatro pets e só moradias com interior", () => {
    expect(Object.keys(petArt.pets).sort()).toEqual([...petIds].sort());
    for (const placeId of petArt.places) {
      expect(townArt.get(`interior/${placeId}`), placeId).toBeTruthy();
      for (const id of petIds) expect((petArt.pets as Record<string, { at: Record<string, unknown> }>)[id].at[placeId], `${id} ${placeId}`).toBeTruthy();
    }
    expect(missingDense(townArt, manifest.dense)).toEqual([]);
  });
});

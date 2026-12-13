import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import type { Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import { transformVibeJamHtml } from "./vite.vibejam";

/** Fontes que o menu usa já no primeiro quadro: pedidas junto com o CSS, sem esperar a folha de estilo chegar. */
const FIRST_FONTS = [/fredoka-latin-wght-normal-[\w-]+\.woff2$/, /nunito-latin-wght-normal-[\w-]+\.woff2$/];

function preloadFirstFonts(): Plugin {
  return {
    name: "preload-first-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((file) => FIRST_FONTS.some((font) => font.test(file)));
        return files.map((file) => ({
          tag: "link",
          attrs: { rel: "preload", href: `/${file}`, as: "font", type: "font/woff2", crossorigin: "" },
          injectTo: "head" as const,
        }));
      },
    },
  };
}

/** Pacotes de terceiros em arquivos próprios: mudam pouco e ficam em cache entre versões do jogo. */
function vendorChunk(id: string): string | undefined {
  if (!id.includes("node_modules")) return undefined;
  if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
  if (/node_modules\/three\//.test(id)) return "three";
  if (/node_modules\/(@react-three|its-fine|zustand|react-use-measure|use-sync-external-store|suspend-react)\//.test(id)) return "r3f";
  return undefined;
}

export default defineConfig(({ command, mode }) => {
  const e2e = mode === "e2e";
  const gameId = e2e ? undefined : loadEnv(mode, process.cwd(), "VITE_VIBEJAM_GAME_ID").VITE_VIBEJAM_GAME_ID;

  return {
    envDir: e2e ? false : undefined,
    plugins: [
      react(),
      preloadFirstFonts(),
      { name: "vibejam-sdk", transformIndexHtml: (html) => transformVibeJamHtml(html, gameId) },
    ],
    // Um valor vazio permite eliminar a avaliação do bundle.
    define: command === "build"
      ? { "import.meta.env.VITE_VIBEJAM_GAME_ID": JSON.stringify(gameId?.trim() ? gameId : "") }
      : undefined,
    // Os testes de interface e as partidas completas passam dos 5 s padrão quando o host está carregado.
    // O servidor (server/) tem os seus próprios testes, com Postgres: `npm test` na pasta dele.
    test: {
      testTimeout: 30_000,
      // Deixa CPU disponível enquanto as suítes de interface e simulação rodam juntas.
      maxWorkers: "50%",
      setupFiles: ["tests/setup-screens.ts"],
      exclude: [...configDefaults.exclude, "server/**", "tests/e2e/**"],
    },
    build: {
      // Arte raster nunca vira texto dentro do JavaScript: cada imagem é um arquivo, baixado só quando a tela a mostra. A
      // exceção são os esboços (`*-esboco.webp`, ~1 kB), que entram no CSS para aparecer já no primeiro quadro. SVGs e o
      // resto seguem o limite padrão.
      assetsInlineLimit: (file) => (/-esboco\.webp$/.test(file) ? true : /\.(avif|webp|png|jpe?g)$/i.test(file) ? false : undefined),
      rollupOptions: { output: { manualChunks: vendorChunk } },
      // O three.js (só na vista C, carregada sob demanda) é um arquivo único acima do aviso padrão de 500 kB.
      chunkSizeWarningLimit: 800,
    },
  };
});

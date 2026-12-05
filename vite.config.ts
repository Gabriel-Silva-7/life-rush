import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // Os testes de interface e as partidas completas passam dos 5 s padrão quando o host está carregado.
  test: { testTimeout: 30_000 },
  build: {
    // A vista C (three + R3F) é um chunk carregado sob demanda; o aviso padrão de 500 kB não se aplica.
    chunkSizeWarningLimit: 1000,
  },
});

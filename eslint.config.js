import tseslint from "typescript-eslint";

export default tseslint.config(
  // Saídas de build: a do jogo e o pacote do servidor (esbuild).
  { ignores: ["dist/", "server/dist/"] },
  ...tseslint.configs.recommended,
  {
    files: ["rules/**/*.{js,mjs,cjs,ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [{
            regex: "^(?!\\./[\\w-]+(?:\\.[\\w-]+)*$|\\.\\./content/(balance|map|catalog|events|jobs|save|scoring|roles|pets|sabotage|newspaper|turns|names|online|portraits)\\.json$)",
            message: "rules/ só pode importar módulos no mesmo diretório e JSONs de conteúdo.",
          }],
        },
      ],
      "no-restricted-syntax": [
        "error",
        "ImportExpression",
        "TSImportEqualsDeclaration",
        "TSImportType",
      ],
      "no-restricted-globals": ["error", "window", "document", "navigator", "globalThis"],
    },
  },
  {
    // rules/online/ (protocolo e sala): o mesmo limite, um nível abaixo. Importa módulos do próprio diretório, de rules/
    // e os JSONs de conteúdo; nada de rede, DOM ou servidor.
    files: ["rules/online/**/*.{js,mjs,cjs,ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [{
            regex: "^(?!\\.\\.?/[\\w-]+(?:\\.[\\w-]+)*$|\\.\\./\\.\\./content/(balance|map|catalog|events|jobs|save|scoring|roles|pets|sabotage|newspaper|turns|names|online|portraits)\\.json$)",
            message: "rules/online/ só pode importar módulos dele mesmo, de rules/ e JSONs de conteúdo.",
          }],
        },
      ],
    },
  },
);

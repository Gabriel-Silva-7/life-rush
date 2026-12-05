import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/"] },
  ...tseslint.configs.recommended,
  {
    files: ["rules/**/*.{js,mjs,cjs,ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [{
            regex: "^(?!\\./[\\w-]+(?:\\.[\\w-]+)*$|\\.\\./content/(balance|map|catalog|events|jobs)\\.json$)",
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
);

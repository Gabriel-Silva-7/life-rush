// Os tipos de Node não entram no tsconfig; aqui só o pedaço que o harness usa para gravar o relatório, ler um arquivo de
// estilo, medir o peso da arte e ler o cabeçalho de uma imagem.
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readFileSync(path: string): Uint8Array;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function statSync(path: string): { size: number };
  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;
}
declare module "node:path" {
  export function dirname(path: string): string;
}

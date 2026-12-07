// Os tipos de Node não entram no tsconfig; aqui só o pedaço que o harness usa para gravar o relatório, ler um arquivo de
// estilo e medir o peso da arte.
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function statSync(path: string): { size: number };
  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;
}
declare module "node:path" {
  export function dirname(path: string): string;
}

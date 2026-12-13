// As telas sob demanda (partida, online, replay, cidade) chegam antes de cada arquivo de teste de interface: assim elas
// desenham na hora, como depois do carregamento em segundo plano no navegador. O caminho com a rede lenta ou falhando
// tem testes próprios. Testes sem DOM (regras, simulações) não carregam nada disso.
if (typeof document !== "undefined") {
  const { loadAllScreens } = await import("../src/screens");
  await loadAllScreens();
}
export {};

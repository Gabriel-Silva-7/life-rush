// Partida online (sala com amigos em outros aparelhos). Ainda não existe: o menu mostra o botão desabilitado com
// "em breve". Este é o ÚNICO ponto a ligar quando a sala existir; nada mais no menu precisa mudar.

/** A sala online está disponível nesta build? Hoje, nunca. */
export function onlineAvailable(): boolean {
  return false;
}

import { isIP } from "node:net";

// Chave de IP para os limites do online. Um IPv4 vale como está. Um IPv6 vale pelo prefixo /64: uma única conexão
// doméstica costuma receber um /64 inteiro, e contar cada endereço à parte deixaria o mesmo aparelho fugir de qualquer
// limite por IP trocando de endereço. Um IPv4 escrito como IPv6 (`::ffff:a.b.c.d`) vale como o IPv4.

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/;

/** Os oito grupos de um IPv6 válido, já sem zona e sem compressão. */
function groupsOf(ip: string): number[] {
  const [head, tail] = ip.includes("::") ? ip.split("::") : [ip, null];
  const parse = (part: string) => (part === "" ? [] : part.split(":")).flatMap((group) => {
    if (!group.includes(".")) return [parseInt(group, 16)];
    const [a, b, c, d] = group.split(".").map(Number);
    return [(a << 8) | b, (c << 8) | d];
  });
  const left = parse(head);
  const right = tail === null ? [] : parse(tail);
  return [...left, ...Array<number>(Math.max(0, 8 - left.length - right.length)).fill(0), ...right];
}

/** A chave de `ip` para os limites: o IPv4, ou o prefixo /64 do IPv6. Texto que não é IP volta como está. */
export function limitKey(ip: string): string {
  const text = ip.trim().toLowerCase().replace(/%.*$/, "");
  const version = isIP(text);
  if (version === 4) return text;
  if (version !== 6) return ip;
  const mapped = MAPPED_V4.exec(text);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  return `${groupsOf(text).slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}

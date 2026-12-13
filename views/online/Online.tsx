import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import online from "../../content/online.json";
import { clockOptions, isRoomCode, normalizeName, onlineConfig, reconnectDelayMs } from "../../rules/online";
import type { ClockOption, CloseReason, ErrorCode, LobbyView } from "../../rules/online";
import { emptyMatch, failureText, matchReduce, normalizeRoomCode, roomLink } from "../../viewkit/live";
import type { LiveClient, RoomInfo, RoomSocket } from "../../viewkit/live";
import "../../src/prototype.css";
import "../town/relief.css";
import "../menu/mainmenu.css";
import "./online.css";
import { OnlineGame } from "./OnlineGame";

// Telas do online ao vivo: criar a sala, entrar pelo link (ou pelo código), o saguão com os 4 lugares e a presença de
// cada um, e a partida (OnlineGame.tsx). Só apresentação e intenção: quem decide tudo é o servidor (o cliente manda
// "tirar", "começar", as jogadas e "sair" e mostra o que volta pelo socket).

/** Por onde se chega: o botão do menu, um link `?sala=` válido ou um link quebrado. */
export type OnlineEntry = { readonly kind: "start" } | { readonly kind: "join"; readonly code: string } | { readonly kind: "bad-link" };

export interface OnlineProps {
  readonly live: LiveClient;
  readonly entry: OnlineEntry;
  /** Nome da conta, se houver sessão (preenche o campo). */
  readonly defaultName?: string;
  readonly onExit: () => void;
  /** A URL de quando o jogo abriu (a vista da partida: cidade ou lista). */
  readonly search?: string;
  /** Falso nos testes: sem a animação da caminhada. */
  readonly animate?: boolean;
}

type Stage =
  | { readonly kind: "start"; readonly notice?: string }
  | { readonly kind: "join"; readonly code: string }
  | { readonly kind: "room"; readonly code: string }
  /** `reload`: a saída é atualizar a página (o jogo mudou de versão). */
  | { readonly kind: "over"; readonly title: string; readonly text: string; readonly reload?: boolean };

const nameMax = onlineConfig.nameMaxLength;

/** Confere o nome antes de mandar (o servidor confere de novo). */
function nameProblem(name: string): string | null {
  const clean = normalizeName(name);
  if (clean === "") return "Digite um nome.";
  if (clean.length > nameMax) return `O nome pode ter até ${nameMax} letras.`;
  return null;
}

export function Online({ live, entry, defaultName = "", onExit, search = "", animate = true }: OnlineProps) {
  const [stage, setStage] = useState<Stage>(() =>
    entry.kind === "join" ? { kind: "join", code: entry.code } : { kind: "start", notice: entry.kind === "bad-link" ? "O link da sala está incompleto. Peça o link de novo ou digite o código." : undefined },
  );
  const [name, setName] = useState(() => defaultName.slice(0, nameMax));

  // O código fica na barra de endereço enquanto há uma sala aberta: recarregar a página volta para ela.
  const roomCode = stage.kind === "room" || stage.kind === "join" ? stage.code : null;
  useEffect(() => {
    live.setRoomInUrl(roomCode);
  }, [live, roomCode]);

  const exit = () => {
    live.setRoomInUrl(null);
    onExit();
  };

  switch (stage.kind) {
    case "start":
      return (
        <StartScreen
          live={live}
          name={name}
          notice={stage.notice}
          onName={setName}
          onCreated={(code) => setStage({ kind: "room", code })}
          onCode={(code) => setStage({ kind: "join", code })}
          onBack={exit}
        />
      );
    case "join":
      return <JoinScreen live={live} code={stage.code} name={name} onName={setName} onJoined={() => setStage({ kind: "room", code: stage.code })} onBack={exit} />;
    case "room":
      return <RoomScreen live={live} code={stage.code} search={search} animate={animate} onOver={(title, text, reload) => setStage({ kind: "over", title, text, reload })} onLeft={exit} />;
    case "over":
      return (
        <Card title={stage.title} kicker="Convidar amigos">
          <p className="ol-text">{stage.text}</p>
          <div className="ol-actions">
            {stage.reload && <button type="button" className="mm-button is-primary" onClick={() => live.reload()} autoFocus>Atualizar a página</button>}
            <button type="button" className={stage.reload ? "mm-small" : "mm-button is-primary"} onClick={exit} autoFocus={!stage.reload}>Voltar ao menu</button>
          </div>
        </Card>
      );
  }
}

function Card({ title, kicker, children }: { title: string; kicker: string; children: ReactNode }) {
  return (
    <div className="proto mm-screen ol-screen" data-screen="online">
      <main className="mm-card ol-card" aria-labelledby="ol-title">
        <header className="ol-head">
          <p className="ol-kicker">{kicker}</p>
          <h1 id="ol-title" className="ol-title">{title}</h1>
        </header>
        {children}
      </main>
    </div>
  );
}

function NameField({ id, name, onName }: { id: string; name: string; onName: (name: string) => void }) {
  return (
    <label className="ol-field" htmlFor={id}>
      <span className="ol-label">Seu nome</span>
      <input id={id} className="ol-input" value={name} maxLength={nameMax} autoComplete="nickname" onChange={(event) => onName(event.currentTarget.value)} />
    </label>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Início: criar uma sala ou digitar um código

function StartScreen({ live, name, notice, onName, onCreated, onCode, onBack }: {
  live: LiveClient;
  name: string;
  notice?: string;
  onName: (name: string) => void;
  onCreated: (code: string) => void;
  onCode: (code: string) => void;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const alive = useAlive();

  async function create(event: FormEvent) {
    event.preventDefault();
    const problem = nameProblem(name);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const result = await live.api.create(normalizeName(name));
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) onCreated(result.data.code);
    else setError(result.message);
  }

  function enter(event: FormEvent) {
    event.preventDefault();
    const clean = normalizeRoomCode(code);
    if (!isRoomCode(clean)) return setCodeError(`O código tem ${onlineConfig.codeLength} letras e números, como no link (?sala=…).`);
    setCodeError(null);
    onCode(clean);
  }

  return (
    <Card title="Convidar amigos" kicker="Online · cada um no seu aparelho">
      {notice && <p className="ol-alert" role="alert">{notice}</p>}
      <form className="ol-form" onSubmit={create} aria-label="Criar sala" noValidate>
        <p className="ol-text">Crie uma sala e mande o link. Até 4 pessoas; as vagas que sobrarem viram bots.</p>
        <NameField id="ol-create-name" name={name} onName={onName} />
        {error && <p className="ol-alert" role="alert">{error}</p>}
        <button type="submit" className="mm-button is-primary" disabled={busy}>{busy ? "Criando a sala…" : "Criar sala"}</button>
      </form>
      <form className="ol-form ol-code" onSubmit={enter} aria-label="Entrar com código" noValidate>
        <label className="ol-field" htmlFor="ol-code">
          <span className="ol-label">Recebeu um código?</span>
          <input id="ol-code" className="ol-input ol-code-input" value={code} placeholder="K7P2QX" autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(event) => setCode(event.currentTarget.value)} />
        </label>
        {codeError && <p className="ol-alert" role="alert">{codeError}</p>}
        <button type="submit" className="mm-button">Entrar na sala</button>
      </form>
      <div className="ol-actions">
        <button type="button" className="mm-small" onClick={onBack}>Voltar ao menu</button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada: quem abriu o link

function JoinScreen({ live, code, name, onName, onJoined, onBack }: {
  live: LiveClient;
  code: string;
  name: string;
  onName: (name: string) => void;
  onJoined: () => void;
  onBack: () => void;
}) {
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const alive = useAlive();
  const joined = useRef(onJoined);
  joined.current = onJoined;

  useEffect(() => {
    let current = true;
    void live.api.info(code).then((result) => {
      if (!current) return;
      if (!result.ok) return setLoadError(result.message);
      setLoadError(null);
      // Este navegador já tem lugar (voltou pelo link ou recarregou a página): direto para o saguão.
      if (result.data.member) return joined.current();
      setInfo(result.data);
    });
    return () => {
      current = false;
    };
  }, [live, code, attempt]);

  async function join(event: FormEvent) {
    event.preventDefault();
    const problem = nameProblem(name);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const result = await live.api.join(code, normalizeName(name));
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) return onJoined();
    setError(result.message);
    // A sala mudou enquanto a pessoa digitava (encheu, começou, fechou): atualiza o que a tela mostra.
    if (["room_full", "wrong_phase", "not_found", "no_room"].includes(result.code)) setAttempt((value) => value + 1);
  }

  const title = info?.host ? `Sala de ${info.host}` : "Entrar na sala";
  const closedReason = info && info.phase !== "lobby" ? failureText({ code: "wrong_phase", message: "" }) : info && info.humans >= info.maxHumans ? failureText({ code: "room_full", message: "" }) : null;
  return (
    <Card title={title} kicker={`Convite · sala ${code}`}>
      {!info && !loadError && <p className="ol-text" role="status">Procurando a sala…</p>}
      {loadError && (
        <>
          <p className="ol-alert" role="alert">{loadError}</p>
          <div className="ol-actions">
            <button type="button" className="mm-button" onClick={() => setAttempt((value) => value + 1)}>Tentar de novo</button>
          </div>
        </>
      )}
      {info && (
        <>
          <p className="ol-text ol-occupancy">
            <strong>{info.humans} de {info.maxHumans}</strong> lugares ocupados{info.phase === "lobby" ? " · esperando para começar" : ""}
          </p>
          {closedReason ? (
            <p className="ol-alert" role="alert">{closedReason}</p>
          ) : (
            <form className="ol-form" onSubmit={join} aria-label="Entrar na sala" noValidate>
              <NameField id="ol-join-name" name={name} onName={onName} />
              {error && <p className="ol-alert" role="alert">{error}</p>}
              <button type="submit" className="mm-button is-primary" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
            </form>
          )}
        </>
      )}
      <div className="ol-actions">
        <button type="button" className="mm-small" onClick={onBack}>Voltar ao menu</button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Sala: a conexão ao vivo (saguão e, depois de começar, a primeira tela da partida)

const errorText: Readonly<Record<ErrorCode, string>> = {
  not_enough_humans: `Precisa de pelo menos ${onlineConfig.minHumans} pessoas para começar.`,
  not_host: "Só o anfitrião pode fazer isso.",
  wrong_phase: "A partida já começou.",
  bad_target: "Essa pessoa não está mais na sala.",
  not_in_room: "Você não está mais nesta sala.",
  rate_limited: "Calma: muitos pedidos seguidos. Espere um instante.",
  bad_message: "Algo deu errado. Se continuar, atualize a página.",
};

const closedText: Readonly<Record<CloseReason, string>> = {
  expired: "A sala ficou tempo demais sem começar e foi fechada.",
  lifetime: "A sala chegou ao tempo máximo e foi fechada.",
  abandoned: "A sala ficou sem ninguém conectado e foi fechada.",
  empty: "Todo mundo saiu, e a sala foi fechada.",
  content: "O jogo foi atualizado e a sala foi fechada.",
};

/** A conexão com a sala: aberta, caída e tentando de novo sozinha, ou caída depois de desistir (sobra o botão). */
type Link = "open" | "retrying" | "lost";

/** O servidor fechou com estes códigos de propósito: outra aba ficou com o lugar, ou o cliente é de outra versão. */
const CLOSE_REPLACED = 4001;
const CLOSE_OUTDATED = 4002;

const overText = {
  left: ["Você saiu da sala", "Você não está mais nesta sala."],
  gone: ["Sala fechada", "Esta sala não existe mais."],
  replaced: ["Sala aberta em outra aba", "Você abriu esta sala em outra aba ou janela. Continue por lá."],
  outdated: ["Atualize a página", "O jogo foi atualizado. Atualize a página para voltar à sala: o seu lugar continua guardado."],
} as const;

function RoomScreen({ live, code, search, animate, onOver, onLeft }: {
  live: LiveClient;
  code: string;
  search: string;
  animate: boolean;
  onOver: (title: string, text: string, reload?: boolean) => void;
  onLeft: () => void;
}) {
  const [lobby, setLobby] = useState<LobbyView | null>(null);
  // A partida: só o que o servidor mandou (a própria `view`, os passos dos outros, o resumo e o resultado).
  const [box, dispatchMatch] = useReducer(matchReduce, emptyMatch);
  const [clockReceivedAt, setClockReceivedAt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [link, setLink] = useState<Link>("open");
  const [restarting, setRestarting] = useState(false);
  // Cada valor novo abre uma conexão nova.
  const [attempt, setAttempt] = useState(0);
  const socket = useRef<RoomSocket | null>(null);
  const leaving = useRef(false);
  const over = useRef(onOver);
  over.current = onOver;
  const alive = useAlive();

  // Reconexão automática: tentativas seguidas que falharam, desde quando a conexão está caída e a espera agendada. A cada
  // tentativa, o aparelho pergunta à API se o lugar ainda existe (o cookie do lugar vai junto) antes de abrir o socket.
  const retry = useRef<{ tries: number; since: number | null; cancel: (() => void) | null; busy: boolean }>({ tries: 0, since: null, cancel: null, busy: false });
  const reconnect = useMemo(() => {
    const stop = () => {
      retry.current.cancel?.();
      retry.current.cancel = null;
    };
    const end = (key: keyof typeof overText) => {
      stop();
      over.current(overText[key][0], overText[key][1], key === "outdated" || undefined);
    };
    const later = () => {
      const state = retry.current;
      stop();
      state.since ??= live.now();
      if (live.now() - state.since >= onlineConfig.reconnect.giveUpMs) {
        setLink("lost");
        return;
      }
      setLink("retrying");
      const wait = reconnectDelayMs(state.tries, live.random());
      state.tries += 1;
      state.cancel = live.schedule(now, wait);
    };
    const now = () => {
      const state = retry.current;
      stop();
      if (state.busy || leaving.current) return;
      state.busy = true;
      void live.api.info(code).then((info) => {
        state.busy = false;
        if (!alive.current || leaving.current) return;
        if (info.ok && !info.data.member) return end("left");
        if (!info.ok && (info.code === "not_found" || info.code === "no_room")) return end("gone");
        // O lugar existe: abre a conexão (a volta só conta quando chega a primeira mensagem). Sem resposta: espera mais.
        if (info.ok) setAttempt((value) => value + 1);
        else later();
      });
    };
    /** A conexão nova respondeu: zera a espera. */
    const back = () => {
      stop();
      if (retry.current.since === null) return;
      retry.current.tries = 0;
      retry.current.since = null;
      setLink("open");
    };
    /** "Reconectar" à mão (depois de desistir) ou o aparelho voltou: tenta agora, com a espera do começo. */
    const restart = () => {
      retry.current.tries = 0;
      retry.current.since = live.now();
      setLink("retrying");
      now();
    };
    return { later, now, back, end, restart, stop, down: () => retry.current.since !== null };
  }, [live, code, alive]);

  useEffect(() => {
    let ended = false;
    const finish = (title: string, text: string, reload?: boolean) => {
      ended = true;
      reconnect.stop();
      connection.close();
      over.current(title, text, reload);
    };
    const finishWith = (key: keyof typeof overText) => finish(overText[key][0], overText[key][1], key === "outdated" || undefined);
    const connection = live.connect(code, {
      onMessage(message) {
        if (ended) return;
        if (message.type === "restarting") {
          setRestarting(true);
          return;
        }
        setRestarting(false);
        reconnect.back();
        switch (message.type) {
          case "lobby":
            // Também a volta ao saguão depois de "Jogar de novo": a partida anterior sai da tela.
            setLobby(message.lobby);
            setNotice(null);
            dispatchMatch({ kind: "reset" });
            return;
          case "game":
          case "steps":
          case "turn":
          case "accepted":
          case "rejected":
            // Na volta (`welcome`), a tela é refeita só com o que o servidor manda: nada do que havia é reaproveitado.
            if (message.type === "game") {
              setClockReceivedAt(performance.now());
              setNotice(null);
            }
            dispatchMatch({ kind: "message", message });
            return;
          case "error":
            setNotice(errorText[message.code] ?? errorText.bad_message);
            return;
          case "kicked":
            return finish("Você saiu da sala", "O anfitrião tirou você da sala.");
          case "closed":
            return finish("Sala fechada", closedText[message.reason] ?? "A sala foi fechada.");
          case "outdated":
            return finishWith("outdated");
          case "replaced":
            return finishWith("replaced");
          default:
            return;
        }
      },
      onClose(closeCode, reason) {
        if (ended || leaving.current) return;
        // O servidor fecha com "left" quem não está mais na sala.
        if (reason === "left") return finishWith("left");
        if (closeCode === CLOSE_REPLACED) return finishWith("replaced");
        if (closeCode === CLOSE_OUTDATED) return finishWith("outdated");
        reconnect.later();
      },
    });
    socket.current = connection;
    return () => {
      ended = true;
      connection.close();
      if (socket.current === connection) socket.current = null;
    };
  }, [live, code, attempt, reconnect]);

  // A aba voltou a ficar visível (o celular corta a conexão em segundo plano) ou a rede voltou: tenta na hora.
  useEffect(
    () =>
      live.onResume(() => {
        if (leaving.current) return;
        if (reconnect.down() || !socket.current?.isOpen()) reconnect.restart();
      }),
    [live, reconnect],
  );
  useEffect(() => () => reconnect.stop(), [reconnect]);

  const send = (message: Parameters<RoomSocket["send"]>[0]) => {
    if (!socket.current?.send(message)) setNotice(link === "open" ? "Sem conexão com a sala. Tente de novo em instantes." : null);
  };

  function leave() {
    leaving.current = true;
    reconnect.stop();
    socket.current?.send({ type: "leave" });
    socket.current?.close();
    onLeft();
  }

  const connection =
    link !== "lost" && (link === "retrying" || restarting) ? (
      <p className="ol-reconnecting" role="status" aria-live="polite">
        <span className="ol-spinner" aria-hidden="true" />
        {restarting ? online.restarting : "Reconectando…"}
      </p>
    ) : link === "lost" ? (
      <div className="ol-lost" role="alert">
        <p>A conexão com a sala caiu.</p>
        <button type="button" className="mm-button" onClick={() => reconnect.restart()}>Reconectar</button>
      </div>
    ) : null;

  if (box.match) {
    return (
      <OnlineGame
        code={code}
        match={box.match}
        clockReceivedAt={clockReceivedAt}
        dispatch={dispatchMatch}
        send={(message) => {
          const ok = socket.current?.send(message) ?? false;
          if (!ok && link === "open") setNotice("Sem conexão com a sala. Tente de novo em instantes.");
          return ok;
        }}
        onExit={leave}
        connection={connection}
        notice={notice}
        search={search}
        animate={animate}
      />
    );
  }
  return (
    <LobbyScreen
      live={live}
      code={code}
      lobby={lobby}
      notice={notice}
      connection={connection}
      onClock={(clock) => send({ type: "options", clock })}
      onKick={(member) => send({ type: "kick", member })}
      onStart={() => send({ type: "start" })}
      onLeave={leave}
    />
  );
}

function LobbyScreen({ live, code, lobby, notice, connection, onClock, onKick, onStart, onLeave }: {
  live: LiveClient;
  code: string;
  lobby: LobbyView | null;
  notice: string | null;
  connection: ReactNode;
  onClock: (clock: ClockOption) => void;
  onKick: (member: number) => void;
  onStart: () => void;
  onLeave: () => void;
}) {
  const link = roomLink(live.origin, code);
  const [copied, setCopied] = useState<string | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const alive = useAlive();

  async function copy() {
    const ok = await live.copy(link);
    if (!alive.current) return;
    if (ok) return setCopied("Link copiado! Mande para os amigos.");
    linkInput.current?.select();
    setCopied("Não deu para copiar sozinho: o link está selecionado, copie com Ctrl+C (ou segure e copie).");
  }

  async function share() {
    if (!live.share) return;
    const result = await live.share({ title: "Life Rush", text: "Vem jogar Life Rush comigo! Entre na sala:", url: link });
    if (!alive.current) return;
    if (result === "failed") void copy();
  }

  const isHost = lobby !== null && lobby.you === lobby.host;
  const humans = lobby?.members.length ?? 0;
  const minHumans = lobby?.minHumans ?? onlineConfig.minHumans;
  const maxHumans = lobby?.maxHumans ?? onlineConfig.seats;
  const host = lobby ? lobby.members[lobby.host] : undefined;
  return (
    <Card title="Saguão" kicker={`Sala ${code}`}>
      <section className="ol-invite" aria-label="Convite">
        <label className="ol-field" htmlFor="ol-link">
          <span className="ol-label">Link da sala</span>
          <input id="ol-link" ref={linkInput} className="ol-input ol-link" value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
        <div className="ol-row">
          <button type="button" className="mm-button" onClick={() => void copy()}>Copiar link</button>
          {live.share && <button type="button" className="mm-button" onClick={() => void share()}>Compartilhar</button>}
        </div>
        <p className="ol-small" role="status">{copied ?? `Ou passe o código: ${code}`}</p>
      </section>

      <section className="ol-seats-box" aria-labelledby="ol-seats-title">
        <h2 id="ol-seats-title" className="ol-subtitle">Lugares <span className="ol-count">{humans} de {maxHumans}</span></h2>
        {lobby === null ? (
          <p className="ol-text" role="status">Conectando à sala…</p>
        ) : (
          <ol className="ol-seats">
            {Array.from({ length: maxHumans }, (_, index) => {
              const member = lobby.members[index];
              if (!member) {
                return (
                  <li key={`vaga-${index}`} className="ol-seat is-empty" data-seat="vaga">
                    <span className="ol-seat-name">Vaga livre</span>
                    <span className="ol-small">Vira bot se ninguém entrar</span>
                  </li>
                );
              }
              const you = index === lobby.you;
              return (
                <li key={`${index}:${member.name}`} className="ol-seat" data-seat="humano" data-connected={member.connected ? "true" : "false"}>
                  <span className="ol-seat-name">{member.name}</span>
                  <span className="ol-tags">
                    {index === lobby.host && <span className="ol-tag is-host">anfitrião</span>}
                    {you && <span className="ol-tag is-you">você</span>}
                    <span className={`ol-tag ${member.connected ? "is-online" : "is-away"}`}>{member.connected ? "online" : "caiu"}</span>
                  </span>
                  {isHost && !you && (
                    <button type="button" className="mm-small ol-kick" aria-label={`Tirar ${member.name} da sala`} onClick={() => onKick(index)}>
                      Tirar
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {lobby && (isHost ? (
        <label className="ol-field">
          <span className="ol-label">{online.clockText.label}</span>
          <select className="ol-input" value={lobby.clock} onChange={(event) => {
            const clock = clockOptions.find((option) => option === event.currentTarget.value);
            if (clock) onClock(clock);
          }}>
            {clockOptions.map((option) => <option key={option} value={option}>{online.clockText.options[option]}</option>)}
          </select>
        </label>
      ) : (
        <p className="ol-text">{online.clockText.label} · {online.clockText.options[lobby.clock]}</p>
      ))}

      {connection}
      {notice && <p className="ol-alert" role="alert">{notice}</p>}

      <footer className="ol-foot">
        {isHost ? (
          <>
            <button type="button" className="mm-button is-primary" disabled={humans < minHumans} aria-describedby="ol-start-info" onClick={onStart}>
              Começar a partida
            </button>
            <p id="ol-start-info" className="ol-small">
              {humans < minHumans ? `Precisa de pelo menos ${minHumans} pessoas. Mande o link!` : `Começa com ${humans} ${humans === 1 ? "pessoa" : "pessoas"}${humans < maxHumans ? ` e ${maxHumans - humans} ${maxHumans - humans === 1 ? "bot" : "bots"}` : ""}; os lugares são sorteados.`}
            </p>
          </>
        ) : (
          lobby && <p className="ol-text ol-waiting">Esperando {host ? host.name : "o anfitrião"} começar a partida…</p>
        )}
        <button type="button" className="mm-small" onClick={onLeave}>Sair da sala</button>
      </footer>
    </Card>
  );
}

/** Ref que diz se o componente ainda está na tela (respostas que chegam depois de sair são ignoradas). */
function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

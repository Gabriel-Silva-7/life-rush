import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import balance from "../../content/balance.json";
import { SoundToggle } from "../../viewkit/sound";
import { Modal } from "../flow/Flow";
import { HowToScore } from "../flow/Score";
import "../../src/prototype.css";
import "../town/menu.css";
import "../flow/flow.css";
import "../flow/score.css";
import "../town/relief.css";
import "./mainmenu.css";

// Menu inicial: a primeira tela do jogo, antes de "Quem joga?". Só apresentação: cada botão chama o App, que monta a
// configuração (ou retoma a partida salva). Nada aqui lê o estado do jogo.

export type OnlineStatus = "checking" | "available" | "unavailable";

export interface MainMenuProps {
  /** Partida solo salva e em andamento neste aparelho (só a semana); ausente = sem "Continuar partida". */
  readonly resume?: { readonly week: number; readonly weeks: number };
  /**
   * "Convidar amigos" (online ao vivo). Ausente: a build não tem o online e o botão nem aparece. `checking`: conferindo
   * se o servidor responde; `unavailable`: o servidor não respondeu e o botão fica desligado com "online indisponível".
   */
  readonly online?: OnlineStatus;
  /** Bloco da conta (só existe com a API configurada). Jogar como convidado nunca depende dele. */
  readonly account?: ReactNode;
  readonly onSolo: () => void;
  readonly onFriends: () => void;
  readonly onResume?: () => void;
  readonly onOnline?: () => void;
}

const onlineNote: Readonly<Record<OnlineStatus, string>> = {
  checking: "Conferindo o servidor…",
  available: "Cada um no seu aparelho, por link",
  unavailable: "Online indisponível: o servidor não respondeu",
};

export function MainMenu({ resume, online, account, onSolo, onFriends, onResume, onOnline }: MainMenuProps) {
  const [how, setHow] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const howButton = useRef<HTMLButtonElement>(null);
  const wasHow = useRef(false);
  // Ao abrir, o foco vai para a ação principal: continuar a partida salva, ou jogar sozinho.
  useEffect(() => first.current?.focus(), []);
  // Ao fechar "Como jogar", o foco volta ao botão que o abriu.
  useEffect(() => {
    if (wasHow.current && !how) howButton.current?.focus();
    wasHow.current = how;
  }, [how]);

  return (
    <div className="proto mm-screen" data-screen="menu">
      <main className="mm-card" aria-labelledby="mm-title" inert={how}>
        <header className="mm-head">
          <h1 id="mm-title" className="mm-logo">
            <span className="mm-logo-word">Life</span> <span className="mm-logo-word is-rush">Rush</span>
          </h1>
          <p className="mm-tagline">12 semanas, uma cidade e o relógio correndo.</p>
        </header>
        <nav className="mm-nav" aria-label="Menu do jogo">
          <ul className="mm-list">
            {resume && onResume && (
              <li>
                <button ref={first} type="button" className="mm-button is-primary" aria-describedby="mm-resume-info" onClick={onResume}>
                  Continuar partida
                </button>
                <p id="mm-resume-info" className="mm-note">Semana {resume.week} de {resume.weeks}, sozinho contra 3 bots</p>
              </li>
            )}
            <li>
              <button ref={resume && onResume ? undefined : first} type="button" className={`mm-button${resume ? "" : " is-primary"}`} aria-describedby="mm-solo-info" onClick={onSolo}>
                Jogar sozinho
              </button>
              <p id="mm-solo-info" className="mm-note">Você contra 3 bots</p>
            </li>
            <li>
              <button type="button" className="mm-button" aria-describedby="mm-friends-info" onClick={onFriends}>
                Jogar com amigos neste aparelho
              </button>
              <p id="mm-friends-info" className="mm-note">De 2 a 4 pessoas, passando o aparelho</p>
            </li>
            {online && (
              <li>
                <button type="button" className="mm-button" disabled={online !== "available"} aria-describedby="mm-online-info" onClick={online === "available" ? onOnline : undefined}>
                  Convidar amigos (online)
                  {online === "unavailable" && <span className="mm-soon">indisponível</span>}
                </button>
                <p id="mm-online-info" className="mm-note">{onlineNote[online]}</p>
              </li>
            )}
          </ul>
        </nav>
        {account && <section className="mm-account" aria-label="Conta">{account}</section>}
        <footer className="mm-foot">
          <button ref={howButton} type="button" className="mm-small" aria-haspopup="dialog" onClick={() => setHow(true)}>
            Como jogar
          </button>
          <SoundToggle className="mm-small" />
        </footer>
      </main>
      {how && (
        <Modal
          id="how-to-play"
          kicker="Life Rush"
          title="Como jogar"
          onEscape={() => setHow(false)}
          footer={<button type="button" className="pm-back" onClick={() => setHow(false)}>Fechar</button>}
        >
          <p className="fl-small">
            A partida tem {balance.weeks} semanas. Em cada uma o tempo é curto para andar pela cidade, trabalhar, estudar, comer e descansar, e não cabe tudo: escolha. A barra da semana enche conforme o tempo passa; quando algo não couber mais, você vai saber ao tentar. No fim, ganha quem somar mais pontos.
          </p>
          <HowToScore />
        </Modal>
      )}
    </div>
  );
}

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import type { Seats } from "../../rules";
import type { AccountController, AccountState, Outcome, SeatChoice } from "../../viewkit/account";
import { Modal } from "../flow/Flow";
import "./account.css";

// Tela "Conta" (opcional): entrar, criar conta, entrar com Google, nível e conquistas, exportar e excluir. O jogo como
// convidado é o padrão e sempre funciona; se a API cai, só aparece "contas indisponíveis". Nada de credencial fica no
// DOM depois do envio do formulário, nem no localStorage.

const useAccount = (controller: AccountController): AccountState => useSyncExternalStore(controller.subscribe, controller.getState);

/** Botão fixo "Conta" da configuração + a tela em diálogo. `seats` são os lugares da configuração (para ligar contas). */
export function AccountDock({ controller, seats }: { controller: AccountController; seats: Seats }) {
  const state = useAccount(controller);
  const [open, setOpen] = useState(false);
  const dock = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // Ao fechar o diálogo o foco volta ao botão que o abriu.
  useEffect(() => {
    if (wasOpen.current && !open) dock.current?.focus();
    wasOpen.current = open;
  }, [open]);
  // Voltar do Google ou abrir um link de e-mail pede a tela Conta.
  useEffect(() => {
    if (state.panelRequest) {
      controller.ackPanelRequest();
      setOpen(true);
    }
  }, [state.panelRequest, controller]);
  // O botão fica no canto de cima, curto, para não cobrir a configuração (nem o "Começar a partida" no telefone).
  const unavailable = state.availability === "unavailable";
  const shown = unavailable ? "Contas indisponíveis" : state.main ? `Conta · nv ${state.main.level.level}` : "Conta";
  const label = unavailable ? "Contas indisponíveis" : state.main ? `Conta: ${state.main.displayName} · nível ${state.main.level.level}` : "Conta";
  return (
    <>
      <button ref={dock} type="button" className="ac-dock" hidden={open} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={label} data-unavailable={unavailable}>
        {shown}
      </button>
      {open && <AccountPanel controller={controller} seats={seats} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Bloco da conta no menu inicial: convidado (com "Entrar"), ou nome, nível, XP e conquistas de quem entrou (com "Minha
 * conta"). Os dois abrem a mesma tela Conta. Jogar como convidado é o padrão e nunca depende disto.
 */
export function MenuAccount({ controller, seats }: { controller: AccountController; seats: Seats }) {
  const state = useAccount(controller);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (state.panelRequest) {
      controller.ackPanelRequest();
      setOpen(true);
    }
  }, [state.panelRequest, controller]);
  const unavailable = state.availability === "unavailable";
  const main = state.main;
  const total = state.config?.achievements.length ?? 0;
  return (
    <>
      {main ? (
        <div className="ac-menu" data-logged="true">
          <p className="ac-menu-who">
            <strong>{main.displayName}</strong> <span className="fl-small">Nível {main.level.level} · {main.level.title}</span>
          </p>
          <div className="ac-bar" role="progressbar" aria-label="XP do nível" aria-valuemin={0} aria-valuemax={main.level.needed} aria-valuenow={main.level.into} aria-valuetext={`${main.level.into} de ${main.level.needed} XP`}>
            <span style={{ width: `${Math.min(100, (main.level.into / main.level.needed) * 100)}%` }} />
          </div>
          <p className="fl-small">
            {main.xp} XP · Conquistas {main.achievements.length}{total ? ` de ${total}` : ""}
          </p>
        </div>
      ) : (
        <p className="fl-small ac-menu-guest">{unavailable ? "Contas indisponíveis agora. O jogo funciona normalmente." : "Jogando como convidado. Com uma conta (opcional) você guarda XP e conquistas."}</p>
      )}
      <button ref={button} type="button" className="mm-small ac-menu-open" aria-haspopup="dialog" onClick={() => setOpen(true)} hidden={open}>
        {unavailable ? "Contas indisponíveis" : main ? "Minha conta" : "Entrar"}
      </button>
      {open && <AccountPanel controller={controller} seats={seats} onClose={() => setOpen(false)} />}
    </>
  );
}

function Field({ id, label, type = "text", value, onChange, autoComplete, required = true, maxLength }: { id: string; label: string; type?: string; value: string; onChange: (value: string) => void; autoComplete?: string; required?: boolean; maxLength?: number }) {
  return (
    <label className="ac-field" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type={type} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} required={required} maxLength={maxLength} spellCheck={false} autoCapitalize="none" />
    </label>
  );
}

function Message({ text }: { text: string | null }) {
  return text ? <p className="ac-error" role="alert">{text}</p> : null;
}

/** Roda um envio de formulário: limpa a senha do estado depois, sempre. */
function useSubmit(run: () => Promise<Outcome>, after: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const outcome = await run();
    setBusy(false);
    if (outcome.ok) after();
    else setError(outcome.message);
  }
  return { busy, error, submit };
}

function AuthForms({ controller, state }: { controller: AccountController; state: AccountState }) {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [sent, setSent] = useState(false);
  const clear = () => setPassword("");
  const login = useSubmit(() => controller.login(email, password), clear);
  const register = useSubmit(() => controller.register({ email, password, displayName: name }), clear);
  const forgot = useSubmit(() => controller.forgot(email), () => setSent(true));

  return (
    <section className="ac-section" aria-label="Entrar ou criar conta">
      <div className="ac-tabs" role="group" aria-label="Escolha">
        <button type="button" aria-pressed={mode === "login"} onClick={() => setMode("login")}>Entrar</button>
        <button type="button" aria-pressed={mode === "register"} onClick={() => setMode("register")}>Criar conta</button>
      </div>
      {mode === "login" && (
        <form className="ac-form" onSubmit={login.submit}>
          <Field id="ac-email" label="E-mail" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={254} />
          <Field id="ac-password" label="Senha" type="password" value={password} onChange={setPassword} autoComplete="current-password" maxLength={128} />
          <Message text={login.error} />
          <button type="submit" className="pm-back" disabled={login.busy}>{login.busy ? "Entrando…" : "Entrar"}</button>
          {state.providers.passwordReset ? (
            <button type="button" className="ac-link" onClick={() => setMode("forgot")}>Esqueci a senha</button>
          ) : (
            <p className="fl-small">A recuperação de senha está desabilitada neste servidor.</p>
          )}
        </form>
      )}
      {mode === "register" && (
        <form className="ac-form" onSubmit={register.submit}>
          <Field id="ac-name" label="Nome de exibição" value={name} onChange={setName} autoComplete="nickname" required={false} maxLength={24} />
          <Field id="ac-email-new" label="E-mail" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={254} />
          <Field id="ac-password-new" label="Senha (mínimo 10 caracteres)" type="password" value={password} onChange={setPassword} autoComplete="new-password" maxLength={128} />
          <Message text={register.error} />
          <button type="submit" className="pm-back" disabled={register.busy}>{register.busy ? "Criando…" : "Criar conta"}</button>
        </form>
      )}
      {mode === "forgot" && (
        <form className="ac-form" onSubmit={forgot.submit}>
          <Field id="ac-email-forgot" label="E-mail da conta" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={254} />
          <Message text={forgot.error} />
          {sent && <p className="fl-small" role="status">Se esse e-mail tiver uma conta, enviamos um link para redefinir a senha.</p>}
          <button type="submit" className="pm-back" disabled={forgot.busy}>Enviar link</button>
          <button type="button" className="ac-link" onClick={() => setMode("login")}>Voltar</button>
        </form>
      )}
      {state.providers.google && (
        <a className="pm-back ac-google" href={controller.googleUrl}>Entrar com Google</a>
      )}
    </section>
  );
}

function LinkGoogle({ controller, email }: { controller: AccountController; email: string }) {
  const [password, setPassword] = useState("");
  const link = useSubmit(() => controller.linkGoogle(password), () => setPassword(""));
  return (
    <form className="ac-form ac-section" onSubmit={link.submit} aria-label="Vincular Google">
      <p className="fl-small" role="status">Já existe uma conta com {email}. Para vincular o Google a ela, entre com a senha dessa conta.</p>
      <Field id="ac-link-password" label="Senha da conta" type="password" value={password} onChange={setPassword} autoComplete="current-password" maxLength={128} />
      <Message text={link.error} />
      <button type="submit" className="pm-back" disabled={link.busy}>Vincular e entrar</button>
    </form>
  );
}

function ResetForm({ controller }: { controller: AccountController }) {
  const [password, setPassword] = useState("");
  const reset = useSubmit(() => controller.resetPassword(password), () => setPassword(""));
  return (
    <form className="ac-form ac-section" onSubmit={reset.submit} aria-label="Nova senha">
      <Field id="ac-reset-password" label="Nova senha (mínimo 10 caracteres)" type="password" value={password} onChange={setPassword} autoComplete="new-password" maxLength={128} />
      <Message text={reset.error} />
      <button type="submit" className="pm-back" disabled={reset.busy}>Trocar senha</button>
    </form>
  );
}

function Profile({ controller, state }: { controller: AccountController; state: AccountState }) {
  const main = state.main!;
  const { level } = main;
  const earned = new Set(main.achievements.map((entry) => entry.id));
  const catalog = state.config?.achievements ?? [];
  return (
    <section className="ac-section" aria-label="Seu progresso">
      <p className="ac-who">
        <strong>{main.displayName}</strong> <span className="fl-small">{main.email}</span>
      </p>
      <p className="ac-level">
        Nível {level.level} · <strong>{level.title}</strong>
      </p>
      <div className="ac-bar" role="progressbar" aria-label="XP do nível" aria-valuemin={0} aria-valuemax={level.needed} aria-valuenow={level.into} aria-valuetext={`${level.into} de ${level.needed} XP`}>
        <span style={{ width: `${Math.min(100, (level.into / level.needed) * 100)}%` }} />
      </div>
      <p className="fl-small">{level.into} / {level.needed} XP para o próximo nível · {main.xp} XP no total</p>
      <h3 className="ac-h">Conquistas ({earned.size}/{catalog.length})</h3>
      <ul className="ac-achievements">
        {catalog.map((entry) => (
          <li key={entry.id} data-earned={earned.has(entry.id)}>
            <strong>{entry.name}</strong> <span className="fl-small">{earned.has(entry.id) ? "obtida" : "bloqueada"}</span>
            <span className="fl-small ac-desc">{entry.description}</span>
          </li>
        ))}
      </ul>
      {state.config?.provisional && <p className="fl-small">Valores de XP e conquistas provisórios, ainda em ajuste.</p>}
      <Data controller={controller} state={state} />
    </section>
  );
}

function Data({ controller, state }: { controller: AccountController; state: AccountState }) {
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  const [word, setWord] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const del = useSubmit(async () => (word === "EXCLUIR" ? controller.deleteAccount(password) : { ok: false, message: "Digite EXCLUIR para confirmar." }), () => {
    setPassword("");
    setConfirming(false);
  });

  async function download() {
    const result = await controller.exportData();
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "life-rush-meus-dados.json";
    link.click();
    URL.revokeObjectURL(url);
    setMessage("Seus dados foram baixados.");
  }

  return (
    <div className="ac-data">
      <div className="ac-actions">
        <button type="button" className="pm-back" onClick={() => void controller.logout()}>Sair</button>
        <button type="button" className="pm-back" onClick={() => void download()}>Exportar meus dados</button>
        <button type="button" className="pm-back ac-danger" onClick={() => setConfirming(!confirming)} aria-expanded={confirming}>Excluir minha conta</button>
      </div>
      {message && <p className="fl-small" role="status">{message}</p>}
      {confirming && (
        <form className="ac-form" onSubmit={del.submit} aria-label="Excluir conta">
          <p className="fl-small">Isso apaga a conta, o XP, as conquistas e os eventos de recompensa. Não dá para desfazer.</p>
          {state.main?.hasPassword && <Field id="ac-del-password" label="Sua senha" type="password" value={password} onChange={setPassword} autoComplete="current-password" maxLength={128} />}
          <Field id="ac-del-word" label="Digite EXCLUIR para confirmar" value={word} onChange={setWord} autoComplete="off" />
          <Message text={del.error} />
          <button type="submit" className="pm-back ac-danger" disabled={del.busy}>Excluir para sempre</button>
        </form>
      )}
    </div>
  );
}

function SeatAccounts({ controller, state, seats }: { controller: AccountController; state: AccountState; seats: Seats }) {
  const humans = seats.flatMap((seat, slot) => (seat.kind === "human" ? [{ slot, name: seat.name || `Lugar ${slot + 1}` }] : []));
  const [picking, setPicking] = useState<number | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const seatLogin = useSubmit(
    () => controller.seatLogin(picking ?? 0, email, password),
    () => {
      setPassword("");
      setEmail("");
      setPicking(null);
    },
  );
  if (humans.length === 0) return null;
  const first = humans[0].slot;
  const choiceOf = (slot: number): SeatChoice => state.choices[slot] ?? (slot === first && state.main ? "main" : "guest");

  function change(slot: number, value: string) {
    if (value === "other") {
      setPicking(slot);
      return;
    }
    setPicking(null);
    if (state.seatLogins[slot]) void controller.seatLogout(slot);
    controller.choose(slot, value as SeatChoice);
  }

  return (
    <section className="ac-section" aria-label="Contas nesta partida">
      <h3 className="ac-h">Quem joga com conta nesta partida</h3>
      <p className="fl-small">Só humanos ganham XP; bots e convidados nunca. Cada lugar entra com a própria conta, um de cada vez; as senhas não ficam na tela depois do envio.</p>
      <ul className="ac-seats">
        {humans.map(({ slot, name }) => {
          const choice = choiceOf(slot);
          const login = state.seatLogins[slot];
          return (
            <li key={slot}>
              <label className="ac-field" htmlFor={`ac-seat-${slot}`}>
                <span>Lugar {slot + 1}: {name}</span>
                <select id={`ac-seat-${slot}`} value={picking === slot ? "other" : choice} onChange={(event) => change(slot, event.target.value)}>
                  <option value="guest">Convidado (sem XP)</option>
                  {state.main && <option value="main">Conta de {state.main.displayName}</option>}
                  {state.availability === "available" && <option value="other">{login ? `Conta de ${login.displayName}` : "Outra conta (e-mail e senha)…"}</option>}
                </select>
              </label>
              {picking === slot && (
                <form className="ac-form" onSubmit={seatLogin.submit} aria-label={`Entrar no lugar ${slot + 1}`}>
                  <Field id={`ac-seat-email-${slot}`} label="E-mail" type="email" value={email} onChange={setEmail} autoComplete="off" maxLength={254} />
                  <Field id={`ac-seat-password-${slot}`} label="Senha" type="password" value={password} onChange={setPassword} autoComplete="off" maxLength={128} />
                  <Message text={seatLogin.error} />
                  <button type="submit" className="pm-back" disabled={seatLogin.busy}>Entrar neste lugar</button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function AccountPanel({ controller, seats, onClose }: { controller: AccountController; seats: Seats; onClose: () => void }) {
  const state = useAccount(controller);
  const humanCount = seats.filter((seat) => seat.kind === "human").length;
  let body: ReactNode;
  if (state.availability === "unavailable") {
    body = <p className="ac-section" role="status">Contas indisponíveis. O jogo continua funcionando normalmente como convidado.</p>;
  } else if (state.availability === "checking") {
    body = <p className="ac-section" role="status">Verificando a conta…</p>;
  } else {
    body = (
      <>
        {state.notice && <p className="fl-small ac-notice" role="status">{state.notice} <button type="button" className="ac-link" onClick={controller.clearNotice}>ok</button></p>}
        {state.resetToken && <ResetForm controller={controller} />}
        {state.pendingLink && !state.main && <LinkGoogle controller={controller} email={state.pendingLink} />}
        {state.main ? <Profile controller={controller} state={state} /> : <AuthForms controller={controller} state={state} />}
        {(state.main || humanCount >= 2) && <SeatAccounts controller={controller} state={state} seats={seats} />}
        <p className="fl-small">Jogar como convidado continua sendo o padrão e sempre funciona. A conta guarda só e-mail, senha (em hash), nome, XP e conquistas.</p>
      </>
    );
  }
  return (
    <Modal id="account" kicker="Life Rush" title="Conta" onEscape={onClose} footer={<button type="button" className="pm-back" onClick={onClose}>Fechar</button>}>
      {body}
    </Modal>
  );
}

/** Avisos discretos de XP e conquistas durante a partida. Região viva educada: leitor de tela anuncia sem interromper. */
export function RewardToasts({ controller }: { controller: AccountController }) {
  const state = useAccount(controller);
  return (
    <div className="ac-toasts" role="status" aria-live="polite" aria-atomic="false">
      {state.toasts.map((toast) => (
        <p key={toast.id} className="ac-toast" data-kind={toast.kind}>{toast.text}</p>
      ))}
    </div>
  );
}

import type { FastifyBaseLogger } from "fastify";

// Interface plugável de e-mail. NENHUM provedor está integrado: em dev o conteúdo (com o link) vai para o log do
// servidor; em produção, sem SMTP integrado, o envio fica desabilitado e a recuperação de senha é desligada, com aviso.
// Para integrar um provedor, implemente `Mailer` e escolha-o em `createMailer` (as variáveis SMTP_* já existem no .env.example).

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  /** Falso = nada é enviado (a interface esconde "Esqueci a senha"). */
  readonly enabled: boolean;
  send(message: MailMessage): Promise<void>;
}

/** Dev: escreve a mensagem no log do servidor. Nunca usado em produção. */
export class LogMailer implements Mailer {
  readonly enabled = true;
  constructor(private readonly log: FastifyBaseLogger) {}
  async send(message: MailMessage): Promise<void> {
    this.log.info({ to: message.to, subject: message.subject, text: message.text }, "e-mail (modo dev, não enviado)");
  }
}

export class DisabledMailer implements Mailer {
  readonly enabled = false;
  async send(): Promise<void> {
    throw new Error("O envio de e-mail está desabilitado.");
  }
}

export function createMailer(kind: "log" | "disabled", log: FastifyBaseLogger, smtpConfigured: boolean): Mailer {
  if (smtpConfigured) log.warn("SMTP_* definido, mas nenhum provedor de e-mail está integrado: o envio segue desabilitado.");
  if (kind === "log") return new LogMailer(log);
  log.warn("Envio de e-mail desabilitado: a recuperação de senha e a verificação de e-mail ficam desligadas.");
  return new DisabledMailer();
}

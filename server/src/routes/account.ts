import type { FastifyInstance } from "fastify";
import { publicAccount } from "../accounts.js";
import { clearSessionCookie, requireAuth } from "../auth.js";
import type { Ctx } from "../context.js";
import { limited } from "./auth.js";

// LGPD: exportar os meus dados (JSON) e excluir a minha conta (apaga tudo, em cascata).

export async function accountRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const { db } = ctx;

  app.get("/api/account/export", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const account = request.auth.account;
    const events = await db.query(
      "select kind, game_id as \"gameId\", seat, week, ref, xp, detail, created_at as \"createdAt\" from xp_events where account_id = $1 order by id",
      [account.id],
    );
    const claims = await db.query("select game_id as \"gameId\", seat, created_at as \"createdAt\" from game_claims where account_id = $1 order by created_at", [account.id]);
    reply.header("content-disposition", 'attachment; filename="life-rush-meus-dados.json"');
    return {
      exportedAt: new Date().toISOString(),
      note: "Estes são todos os dados que o Life Rush guarda sobre você. A senha só existe como hash (argon2id) e não é exportada.",
      account: await publicAccount(db, account),
      games: claims.rows,
      rewardEvents: events.rows,
    };
  });

  app.delete("/api/account", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const account = request.auth.account;
    if (limited(ctx, request, reply, "delete", account.email, { max: 20, windowMs: 60 * 60 * 1000 }, { max: 5, windowMs: 60 * 60 * 1000 })) return;
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    if (body.confirm !== "EXCLUIR") {
      return reply.code(400).send({ error: "confirmacao_necessaria", message: 'Para excluir, confirme com a palavra "EXCLUIR".' });
    }
    // Quem tem senha a repete: um navegador esquecido aberto não basta para apagar a conta.
    if (account.password_hash) {
      const password = typeof body.password === "string" ? body.password : "";
      if (!(await ctx.hasher.verify(account.password_hash, password))) {
        return reply.code(401).send({ error: "senha_incorreta", message: "Senha incorreta." });
      }
    }
    await db.query("delete from accounts where id = $1", [account.id]);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });
}

# Servidor da conta (Life Rush). Multi-stage: compila o TypeScript e leva só o necessário para rodar.
FROM node:22-bookworm-slim AS build
# Mesma estrutura do repositório (server/, rules/, content/): o servidor importa rules/ (as regras do jogo e o núcleo da
# sala online) por caminho relativo, e o esbuild empacota rules/ e os JSONs de content/ num arquivo só (dist/src/).
WORKDIR /repo/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
COPY rules ../rules
COPY content ../content
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/server/node_modules ./node_modules
COPY --from=build /repo/server/dist ./dist
COPY server/package.json ./package.json
COPY server/migrations ./migrations
COPY server/data ./data
# Números de XP e conquistas (provisórios): o mesmo arquivo que o jogo lê.
COPY content/xp.json ./content/xp.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/index.js"]

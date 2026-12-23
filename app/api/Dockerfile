# Imagen de api y worker (cambia la orden) y, con --target migraciones, la que
# aplica las migraciones. El contexto es la raíz del repositorio porque el
# asistente necesita app/claude compilado:
#   docker build -f app/api/Dockerfile .
# Debian y no Alpine: el binario de Claude, Prisma y DuckDB van con glibc.
FROM node:24.24.0-bookworm-slim AS base
# Prisma mira la versión de openssl para elegir su motor de migraciones.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*

# Servidor MCP del asistente (app/claude/dist no se versiona).
FROM base AS claude
WORKDIR /app/claude
COPY app/claude/package.json app/claude/package-lock.json ./
# --legacy-peer-deps: openapi-typescript aún no declara compatibilidad con TypeScript 7.
RUN npm ci --legacy-peer-deps --ignore-scripts
COPY app/claude ./
RUN npm run build && npm prune --omit=dev --legacy-peer-deps --ignore-scripts

FROM base AS build
WORKDIR /app/api
COPY app/api/package.json app/api/package-lock.json ./
# De los scripts de instalación solo hace falta el que descarga el motor de
# migraciones; sin él, `prisma migrate deploy` lo buscaría en Internet al arrancar.
RUN npm ci --ignore-scripts && npm rebuild @prisma/engines
COPY app/api ./
RUN npx prisma generate && npm run build

# Lleva las dependencias de desarrollo (Prisma CLI). Solo se ejecuta y termina.
FROM build AS migraciones
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM build AS produccion
RUN npm prune --omit=dev --ignore-scripts

FROM base AS runtime
ENV NODE_ENV=production
ARG CLAUDE_CODE_VERSION=2.1.355
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force \
 && claude --version
# Un volumen nuevo hereda el dueño de la carpeta sobre la que se monta.
RUN install -d -o node -g node /datos /home/node/.claude
# Rutas hermanas: la API busca ../claude/dist/main.js.
COPY --from=claude /app/claude/package.json /app/claude/
COPY --from=claude /app/claude/node_modules /app/claude/node_modules
COPY --from=claude /app/claude/dist /app/claude/dist
WORKDIR /app/api
COPY --from=produccion /app/api/package.json ./
COPY --from=produccion /app/api/node_modules ./node_modules
COPY --from=produccion /app/api/dist ./dist
# Lo que el asistente y los lectores buscan al trabajar, no al arrancar: si falta, que
# falle aquí. Las skills viajan en dist, como recursos de la API.
RUN test -x /bin/sh && test -f ../claude/dist/main.js \
 && ls dist/modules/assistant/skills/*/SKILL.md dist/modules/assistant/chat/_base.md >/dev/null \
 && test -f dist/modules/collection/recipe-child.js \
 && test -f dist/modules/assistant/web-search/web-search-hook.js
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]

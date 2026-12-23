# Web de Next con salida autónoma (output: "standalone" en next.config.ts).
# El contexto es la raíz del repositorio: docker build -f app/web/Dockerfile .
# El build descarga las fuentes Geist de Google: necesita Internet.
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY app/web/package.json app/web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY app/web ./
RUN npm run build

FROM node:24.24.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# De node: Next escribe su caché en .next/cache.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]

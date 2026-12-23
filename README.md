# VigIA

Inteligencia de mercado de Ingenius Tecnologías. «chismoso» es su nombre técnico. Marca: [docs/marca.md](docs/marca.md).

Monorepo con la API, la web y el plugin de Claude. Cada aplicación tiene su propio `package.json`; no hay workspace en la raíz.

| Carpeta | Qué es |
|---|---|
| `app/api/` | Backend NestJS + Prisma: API (`127.0.0.1:4000`) y worker de tareas (pg-boss) |
| `app/web/` | Dashboard en Next.js (`localhost:3000`), cliente de la API |
| `app/claude/` | Plugin de Claude Code y servidor MCP; lo usa el asistente del dashboard |

En `app/api/src`, `core/` tiene lo transversal (auth, prisma, audit, jobs…) y `modules/` las funcionalidades.

## Arranque en local

Requisitos: Node 24 y PostgreSQL en `localhost:5432`.

1. Bases de datos: `createdb chismoso && createdb chismoso_test`
2. API: en `app/api`, copia `.env.example` a `.env`, rellénalo y ejecuta `npm ci`, `npx prisma migrate deploy` y `npm run dev`.
3. Web: en `app/web`, copia `.env.example` a `.env.local` con la misma `WEB_CLIENT_KEY` que la API y ejecuta `npm ci` y `npm run dev`.
4. Plugin: en `app/claude`, copia `.env.example` a `.env` con la misma `PLUGIN_CLIENT_KEY` que la API y ejecuta `npm ci --force` y `npm run build`. En `app/api/.env`, usa `ASSISTANT_MCP_SERVER=../claude/dist/main.js` y `ASSISTANT_PLUGIN_DIR=../claude`.

## Docker y servidor

- En tu equipo, con datos: `bash infra/arrancar.sh`.
- En un servidor: `bash deploy-vps.sh`. Guía: [docs/despliegue.md](docs/despliegue.md).

## Tipos de la API en la web

Si cambia la API: `npm run gen:openapi` en `app/api` y después `npm run gen:api` en `app/web`.

## Tests

`npm test` en cada aplicación. Los e2e de la API (`npm run test:e2e` en `app/api`) usan `chismoso_test`; antes, aplica ahí las migraciones: `DATABASE_URL=<url de chismoso_test> npx prisma migrate deploy`.

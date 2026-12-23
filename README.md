# Chismoso

Monorepo con la API y la web. Cada aplicación tiene su propio `package.json`; no hay workspace en la raíz.

| Carpeta | Qué es |
|---|---|
| `app/api/` | Backend NestJS + Prisma: API (`127.0.0.1:4000`) y worker de tareas (pg-boss) |
| `app/web/` | Dashboard en Next.js (`localhost:3000`), cliente de la API |

En `app/api/src`, `core/` tiene lo transversal (auth, prisma, audit, jobs…) y `modules/` las funcionalidades.

## Arranque en local

Requisitos: Node 24 y PostgreSQL en `localhost:5432`.

1. Bases de datos: `createdb chismoso && createdb chismoso_test`
2. API: en `app/api`, copia `.env.example` a `.env`, rellénalo y ejecuta `npm ci`, `npx prisma migrate deploy` y `npm run dev`.
3. Web: en `app/web`, copia `.env.example` a `.env.local` con la misma `WEB_CLIENT_KEY` que la API y ejecuta `npm ci` y `npm run dev`.

## Tipos de la API en la web

Si cambia la API: `npm run gen:openapi` en `app/api` y después `npm run gen:api` en `app/web`.

## Tests

`npm test` en cada aplicación. Los e2e de la API (`npm run test:e2e` en `app/api`) usan `chismoso_test`; antes, aplica ahí las migraciones: `DATABASE_URL=<url de chismoso_test> npx prisma migrate deploy`.

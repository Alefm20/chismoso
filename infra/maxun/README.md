# Maxun: lector con navegador (opcional)

Lee tiendas que solo enseñan sus precios al abrirlas en un navegador. Está apagado y Chismoso funciona sin él. **Nada de esta guía se ha probado todavía con un Maxun real.**

Aquí solo está la guía. Lo demás ya tiene su sitio:

- Servicios, versiones fijas, límites de memoria y redes: perfil `maxun` de `docker-compose.yml`. No publica ningún puerto.
- Variables: bloque Maxun de `infra/.env.example`.
- Cortafuegos: `docs/despliegue.md`, apartado «Maxun (opcional)».

## Instalar

1. Comprueba que el servidor tiene 12 GB de memoria o más.
2. Pon las reglas de cortafuegos de `docs/despliegue.md`. Sin ellas, el navegador de Maxun podría intentar llegar a la red privada del servidor.
3. Rellena en `.env` las variables internas, cada una con un valor distinto: `MAXUN_DB_PASSWORD`, `MAXUN_JWT_SECRET`, `MAXUN_SESSION_SECRET`, `MAXUN_ENCRYPTION_KEY`, `MAXUN_MINIO_PASSWORD` y `MAXUN_BROWSER_TOKEN`.
4. Arranca: `docker compose --profile maxun up -d`.
5. Consigue la clave de su API (apartado siguiente).
6. Pon en `.env` `MAXUN_API_URL=http://maxun-puerta:8080` y `MAXUN_API_KEY`, y vuelve a crear los dos servicios que las usan: `docker compose --profile maxun up -d api worker`.
7. En Chismoso, abre Configuración › Lector con navegador: tiene que decir «Conectado».

## La clave de la API: PENDIENTE

La clave la crea Maxun para una cuenta suya, normalmente desde su panel web. El perfil `maxun` no incluye ese panel, para no abrir otra entrada al servidor. Falta comprobar con un Maxun real cómo crear la cuenta y la clave sin él. Hasta entonces no se puede terminar la instalación.

La clave solo va en `.env`. No la escribas en un chat, en una incidencia ni en el repositorio.

## Qué significa cada estado

| Estado | Qué pasa | Qué mirar |
|---|---|---|
| Conectado | Maxun contesta | Nada. Con una clave equivocada también podría salir: falta comprobarlo |
| Sin configurar | Falta la dirección o la clave, o no valen | `MAXUN_API_URL` y `MAXUN_API_KEY` en `.env` |
| Caído | No contesta, contesta mal o rechaza la clave | `docker compose --profile maxun ps` y los registros de `maxun-puerta` y `maxun-backend` |

La pantalla no da más detalle a propósito: el motivo puede nombrar equipos de la red interna.

## Antes de leer tiendas reales

Sin estas dos no se usa:

- [ ] Con qué nombre se presenta su navegador (User-Agent). Chismoso exige un agente identificado.
- [ ] Si trae activadas técnicas para esquivar bloqueos. Tienen que poder apagarse.

Y hay que confirmar lo que `maxun-client.ts` da por supuesto:

- [ ] Al crear un robot contesta 201, con el identificador en `data.recording_meta.id`.
- [ ] Forma del HTML que devuelve, y si conserva los datos JSON-LD.
- [ ] Si informa de la dirección final y dónde.
- [ ] Qué estados puede tener una lectura en espera, además de `running`.
- [ ] Si da por terminada una página que todavía no se ha dibujado.
- [ ] Qué pasa al borrar un robot en marcha.
- [ ] Si `/api/sdk/status` rechaza una clave equivocada.
- [ ] Si su navegador arranca sin los permisos especiales que propone Maxun; el perfil no se los da.

## Robots que se quedan

Chismoso crea un robot temporal por página, llamado `chismoso-…`, y lo borra al terminar. Si algo falla a mitad puede quedar alguno; cuando se sabe, el registro del worker lo avisa con su nombre o su ruta. Todavía no hay limpieza automática.

## Apagarlo

Vacía `MAXUN_API_URL` y `MAXUN_API_KEY`, y después:

```bash
docker compose up -d api worker
docker compose --profile maxun stop maxun-puerta maxun-backend maxun-navegador maxun-postgres maxun-archivos
```

# Desplegar Chismoso en un servidor

Los datos de esta guía son de ejemplo: `chismoso.example.com`, `persona@example.com`.

> **Estado.** Esta configuración todavía no se ha arrancado con Docker. Los puntos marcados
> **PENDIENTE** los cierran otros encargos; hasta entonces no la uses en producción.

## Qué se instala

| Servicio | Qué hace | Red pública |
|---|---|---|
| `caddy` | Recibe a los navegadores y pone el certificado HTTPS | 80 y 443 |
| `web` | Las pantallas | No |
| `api` | Datos y asistente | No |
| `worker` | Tareas en segundo plano | No |
| `postgres` | Base de datos, PostgreSQL 18 | No |
| `copias` | Copia cifrada diaria, guarda 14 días | No |
| `migracion`, `rol-api` | Preparan la base y terminan | No |

`migracion` y `rol-api` aparecen como «Exited (0)»: es lo correcto. Si una falla, `api` y `worker` no arrancan.

## Qué hace falta

- Un servidor Linux con Docker Engine 28 o posterior y Docker Compose 2.24.4 o posterior.
- 4 GB de memoria y 20 GB de disco libres; 8 GB o más si activas Maxun. Son estimaciones: revísalas con `docker stats`.
- Un nombre de dominio que apunte a la dirección del servidor.
- Los puertos 80 y 443 abiertos. Ningún otro, salvo el de SSH.
- La clave de la API de Claude de la empresa.

## Primera instalación

1. Entra en la carpeta del proyecto, en el servidor, y crea el archivo de configuración:

   ```bash
   cp infra/.env.example .env
   chmod 600 .env
   ```

2. Rellena `.env`. El propio archivo explica cada valor. Obligatorios: `DOMINIO`, `ACME_EMAIL`, `POSTGRES_PASSWORD`, `DB_API_PASSWORD`, `WEB_CLIENT_KEY`, `PLUGIN_CLIENT_KEY` y `BACKUP_KEY`. Genera una clave distinta para cada uno:

   ```bash
   openssl rand -hex 32
   ```

3. Guarda `BACKUP_KEY` también **fuera del servidor**, en un gestor de contraseñas. Sin ella las copias no se pueden abrir.

4. Comprueba la configuración. Si falta algo, dice qué:

   ```bash
   docker compose config --quiet
   ```

5. Construye y arranca. La primera vez tarda varios minutos y necesita Internet:

   ```bash
   docker compose build
   docker compose up -d
   ```

6. Comprueba que `api`, `worker`, `web`, `caddy`, `postgres` y `copias` salen como «healthy»:

   ```bash
   docker compose ps -a
   ```

7. **PENDIENTE (S2-A y S2-B).** Crea la persona dueña con `SEED_OWNER_EMAIL` y `SEED_OWNER_PASSWORD`. La orden prevista es la de abajo. Después, borra la contraseña de `.env`.

   ```bash
   docker compose run --rm migracion npm run db:seed
   ```

8. Abre `https://chismoso.example.com`.

**PENDIENTE (S2-C).** Mientras no exista el inicio de sesión, cualquiera que conozca la dirección puede entrar. No abras los puertos 80 y 443 hasta entonces.

## Actualizar

1. Haz una copia antes:

   ```bash
   docker compose exec copias bash /opt/backup/backup.sh
   ```

2. Trae la versión nueva del código y arranca. Las migraciones se aplican solas antes que la API:

   ```bash
   docker compose build
   docker compose up -d
   ```

## Si algo no arranca

```bash
docker compose ps -a
docker compose logs --tail 100 api
docker compose logs migracion rol-api
```

- **`rol-api`: «Las migraciones no han creado el rol chismoso_api».** El código no incluye aún la migración de roles (S2-A).
- **No hay certificado.** Revisa que el dominio apunte al servidor y que los puertos 80 y 443 estén abiertos: `docker compose logs caddy`.
- **El chat no responde.** Revisa `ANTHROPIC_API_KEY`. PENDIENTE (S5-A): hoy la API no entrega esa clave a Claude.

No compartas la salida de `docker compose config` ni de `docker inspect`: contienen las contraseñas.

## Copias

Se hace una al instalar y otra cada día a `BACKUP_TIME`. Se borran las de más de 14 días. `copias` sale como «unhealthy» si no hay ninguna de las últimas 26 horas.

Ver las que hay:

```bash
docker compose exec copias ls -lh /var/lib/postgresql
```

**Guarda copias fuera del servidor.** Si se pierde el servidor, se pierden las de dentro. Ya van cifradas:

```bash
docker compose cp copias:/var/lib/postgresql/chismoso_20270101T081500Z.dump.enc .
```

**Los archivos adjuntos del chat no van en esa copia.** Este archivo **no va cifrado**, trátalo como confidencial:

```bash
docker compose exec -T api tar -C /datos -czf - . > adjuntos.tar.gz
```

## Restaurar una copia

Se restaura en una base nueva y se cambia por la actual solo si todo coincide. La actual no se borra. Los ejemplos suponen `POSTGRES_USER=chismoso` y `POSTGRES_DB=chismoso`.

**En un servidor nuevo**, haz antes los pasos 1 a 4 de la instalación con la misma `BACKUP_KEY`, y además:

```bash
docker compose build
docker compose up -d copias
docker compose cp chismoso_20270101T081500Z.dump.enc copias:/var/lib/postgresql/
docker compose exec -u root copias chmod 644 /var/lib/postgresql/chismoso_20270101T081500Z.dump.enc
```

Eso crea también los roles, que no viajan en la copia. La última línea hace falta porque el archivo llega con otro dueño.

1. Crea una base vacía:

   ```bash
   docker compose exec postgres createdb -U chismoso chismoso_restaurada
   ```

2. Restaura. Cambia el nombre de la copia por el tuyo:

   ```bash
   docker compose exec copias bash /opt/backup/restore.sh \
     /var/lib/postgresql/chismoso_20270101T081500Z.dump.enc chismoso_restaurada
   ```

   Debe terminar con «Restauración correcta» y las mismas filas en las dos columnas. **Si no, para aquí**: la aplicación sigue con su base de siempre.

3. Para lo que usa la base y cambia los nombres:

   ```bash
   docker compose stop web worker api copias
   docker compose exec postgres psql -U chismoso -d postgres -v ON_ERROR_STOP=1 \
     -c 'ALTER DATABASE chismoso RENAME TO chismoso_anterior' \
     -c 'ALTER DATABASE chismoso_restaurada RENAME TO chismoso'
   ```

4. Arranca. Se aplican las migraciones que falten y se repone el permiso de la aplicación:

   ```bash
   docker compose up -d
   docker compose ps -a
   ```

5. Si tienes los adjuntos guardados, devuélvelos:

   ```bash
   docker compose exec -T api tar -C /datos -xzf - < adjuntos.tar.gz
   ```

Para volver atrás, repite el paso 3 con los nombres al revés. Borra `chismoso_anterior` cuando estés seguro.

Ensaya los pasos 1 y 2 de vez en cuando: una copia que nunca se ha restaurado no es una copia segura. Al terminar el ensayo, borra solo la base de prueba:

```bash
docker compose exec postgres dropdb -U chismoso chismoso_restaurada
```

## Cambiar contraseñas y claves

- `DB_API_PASSWORD`, claves de cliente, clave de Claude: cambia `.env` y ejecuta `docker compose up -d`.
- `POSTGRES_PASSWORD`: cámbiala primero en la base, luego en `.env`, y ejecuta `docker compose up -d`.

  ```bash
  docker compose exec postgres psql -U chismoso -d chismoso -c '\password chismoso'
  ```

- `BACKUP_KEY`: las copias anteriores siguen necesitando la clave antigua. Guarda las dos.

## Maxun (opcional)

Lee tiendas que solo muestran los precios con JavaScript. Está apagado. **PENDIENTE (S9-B)**: probarlo y explicar cómo se obtiene `MAXUN_API_KEY`.

Su navegador abre páginas de terceros. Sus contenedores no comparten red con la base, la API ni la web, pero sí salen a Internet y podrían intentar llegar al propio servidor o a su red privada. Antes de activarlo, ciérrales ese paso con estas reglas (sin probar todavía; se pierden al reiniciar si no las guardas con la herramienta de tu sistema):

```bash
sudo iptables -I INPUT -i br-maxun -j DROP
for red in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  sudo iptables -I DOCKER-USER -i br-maxun ! -o br-maxun -d "$red" -j DROP
done
```

Rellena las variables `MAXUN_*` de `.env` y arranca:

```bash
docker compose --profile maxun up -d
```

## Probar en tu equipo

Con `DOMINIO=localhost` en `.env`. Todo queda solo en `127.0.0.1`, y el navegador avisa del certificado porque es propio:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

## Lo que no debes ejecutar

`docker compose down -v` borra los volúmenes: la base, los adjuntos y las copias. Para parar sin perder nada, usa `docker compose stop`.

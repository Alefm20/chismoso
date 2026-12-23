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

- Un servidor Linux con Docker Engine 28 o posterior y Docker Compose 2.24.4 o posterior (`docker compose version`). Con una versión anterior no uses esta guía: la clave de las copias y el archivo de desarrollo dependen de ella.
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

2. Rellena `.env`. El propio archivo explica cada valor. Obligatorios: `DOMINIO`, `ACME_EMAIL`, `POSTGRES_PASSWORD`, `DB_API_PASSWORD`, `WEB_CLIENT_KEY`, `PLUGIN_CLIENT_KEY`, `AUTH_SECRET` y `BACKUP_KEY`. Genera una clave distinta para cada uno:

   ```bash
   openssl rand -hex 32
   ```

3. Guarda `BACKUP_KEY` también **fuera del servidor**, en un gestor de contraseñas. Sin ella las copias no se pueden abrir.

4. Comprueba la configuración. Si falta algo, dice qué:

   ```bash
   docker compose config --quiet
   ```

5. Construye. La primera vez tarda varios minutos y necesita Internet:

   ```bash
   docker compose build
   ```

6. Prueba primero sin abrirlo a Internet. Pon `DOMINIO=localhost` y arranca con el archivo de desarrollo, que publica todo solo en `127.0.0.1`:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
   ```

   Para verlo desde tu equipo, abre un túnel y entra en `https://localhost:8443` (el navegador avisa del certificado, porque es propio):

   ```bash
   ssh -L 8443:127.0.0.1:443 persona@chismoso.example.com
   ```

   Cuando todo vaya bien y hayas creado a la persona dueña (paso 8), pon tu dominio en `.env` y abre 80 y 443 al público con:

   ```bash
   docker compose up -d
   ```

7. Comprueba que `api`, `worker`, `web`, `caddy`, `postgres` y `copias` salen como «healthy»:

   ```bash
   docker compose ps -a
   ```

8. Crea la persona dueña. Los datos se dan solo a esta orden y no se guardan en `.env`:

   ```bash
   export SEED_OWNER_EMAIL=persona@example.com
   read -rsp 'Contraseña: ' SEED_OWNER_PASSWORD && export SEED_OWNER_PASSWORD
   docker compose run --rm -e SEED_OWNER_EMAIL -e SEED_OWNER_PASSWORD migracion npm run db:seed
   unset SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
   ```

   Usa un correo y una contraseña propios del servidor, nunca los de las pruebas en local.

9. Abre `https://chismoso.example.com` y entra.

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

3. Carga los permisos nuevos que traiga la versión. No cambia a las personas ni sus contraseñas:

   ```bash
   docker compose run --rm migracion npm run db:seed
   ```

## Si algo no arranca

```bash
docker compose ps -a
docker compose logs --tail 100 api
docker compose logs migracion rol-api
```

- **`rol-api`: «No existe el rol chismoso_api: aplica antes las migraciones».** `migracion` no ha creado los roles: mira su registro y comprueba que el código incluye la migración de roles.
- **`rol-api`: «Cannot find module … ensure-api-role.mjs».** El código es anterior a ese script (S2-A). Actualízalo y repite `docker compose build`.
- **No hay certificado.** Revisa que el dominio apunte al servidor y que los puertos 80 y 443 estén abiertos: `docker compose logs caddy`.
- **El chat no responde.** Revisa `ANTHROPIC_API_KEY`. La entrega de esa clave llega con S5-A; con una versión anterior el asistente no funciona en el servidor.

No compartas la salida de `docker compose config` ni de `docker inspect`: contienen las contraseñas.

## Copias

Se hace una al instalar y otra cada día a `BACKUP_TIME`. Se borran las de más de 14 días, pero siempre se conservan las 14 más recientes, aunque sean más antiguas. `copias` sale como «unhealthy» si ninguna ha terminado bien en las últimas 26 horas.

**No cambies el nombre de las copias.** Va firmado, y al restaurar se comprueba.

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
docker compose exec -T copias sh -c 'umask 077; cat > /var/lib/postgresql/chismoso_20270101T081500Z.dump.enc' < chismoso_20270101T081500Z.dump.enc
```

Eso crea también los roles, que no viajan en la copia. El nombre debe ser el mismo a los dos lados.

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
   docker compose exec postgres psql -U chismoso -d postgres -v ON_ERROR_STOP=1 --single-transaction \
     -c 'ALTER DATABASE chismoso RENAME TO chismoso_anterior' \
     -c 'ALTER DATABASE chismoso_restaurada RENAME TO chismoso'
   ```

   Los dos cambios van juntos: si uno falla, no se hace ninguno y la base de siempre conserva su nombre. Lo normal es que falle porque algo sigue conectado («is being accessed by other users»). Mira qué es, ciérralo y repite la orden:

   ```bash
   docker compose exec postgres psql -U chismoso -d postgres \
     -c 'SELECT pid, datname, usename, application_name FROM pg_stat_activity WHERE datname IS NOT NULL'
   ```

   Si prefieres dejarlo, ejecuta `docker compose up -d`: la aplicación vuelve con su base de siempre.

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

- `DB_API_PASSWORD`, claves de cliente, `AUTH_SECRET` (todo el mundo tiene que volver a entrar), clave de Claude: cambia `.env` y ejecuta `docker compose up -d`.
- `POSTGRES_PASSWORD`: cámbiala primero en la base, luego en `.env`, y ejecuta `docker compose up -d`.

  ```bash
  docker compose exec postgres psql -U chismoso -d chismoso -c '\password chismoso'
  ```

- `BACKUP_KEY`: cámbiala en `.env` y vuelve a crear el contenedor. Las copias anteriores siguen necesitando la clave antigua: guarda las dos.

  ```bash
  docker compose up -d --force-recreate copias
  ```

## Con qué usuario se ejecuta cada contenedor

`api`, `worker`, `web`, `migracion`, `rol-api` y `copias` usan un usuario sin privilegios. Estas imágenes de terceros empiezan como root, y se acepta por estos motivos:

- **`caddy`**: sus carpetas de certificados son de root y abre los puertos 80 y 443. Solo conserva el permiso de abrir puertos bajos.
- **`maxun-puerta`**: es la misma imagen, con el mismo recorte. No guarda nada.
- **`postgres` y `maxun-postgres`**: la imagen oficial prepara la carpeta de datos como root y pasa al usuario `postgres` antes de arrancar la base.
- **`maxun-backend` y `maxun-navegador`**: sus imágenes no definen otro usuario. Se les quitan todos los permisos especiales de root y no comparten red con lo nuestro.
- **`maxun-archivos`**: se deja el usuario de su imagen; no se ha comprobado cuál es. Solo está en una red interna de Maxun.

Ninguno puede ganar privilegios nuevos (`no-new-privileges`).

## Maxun (opcional)

Lee tiendas que solo muestran los precios con JavaScript. Está apagado. La instalación, paso a paso, y lo que falta por comprobar están en `infra/maxun/README.md`. **PENDIENTE**: probarlo y saber cómo se obtiene `MAXUN_API_KEY`.

Su navegador abre páginas de terceros. Sus contenedores no comparten red con la base, la API ni la web, pero sí salen a Internet y podrían intentar llegar al propio servidor o a su red privada. Antes de activarlo, ciérrales ese paso con estas reglas (sin probar todavía; se pierden al reiniciar si no las guardas con la herramienta de tu sistema). **Solo cubren IPv4**: Docker no da IPv6 a estas redes salvo que lo actives; si lo haces, repítelas con `ip6tables` y las redes privadas de IPv6 (`fc00::/7`, `fe80::/10`):

```bash
sudo iptables -I INPUT -i br-maxun -j DROP
for red in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  sudo iptables -I DOCKER-USER -i br-maxun ! -o br-maxun -d "$red" -j DROP
done
```

Con ellas, el navegador tampoco llega a un DNS de red privada. Por eso `docker-compose.yml` le pone DNS públicos (`1.1.1.1` y `9.9.9.9`).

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

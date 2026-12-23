# Desplegar Chismoso en un servidor

Esta guía es para quien administra el servidor. No hace falta conocer el proyecto: basta con saber abrir una terminal en el servidor y editar un archivo de texto.

Chismoso es una aplicación web para vigilar precios de la competencia. Se instala en un solo servidor con Docker. Todas las órdenes se ejecutan **en la carpeta del proyecto**, la que contiene `docker-compose.yml`. Los datos de los ejemplos son inventados: `chismoso.example.com`, `persona@example.com`.

| Quiero… | Apartado |
|---|---|
| Instalarlo con una sola orden | «Con un solo programa» |
| Instalarlo paso a paso | «Primera instalación» |
| Poner una versión nueva | «Actualizar» |
| Deshacer una actualización | «Volver a la versión anterior» |
| Guardar o recuperar los datos | «Copias» y «Restaurar una copia» |
| Entender un fallo | «Si algo no arranca» |

> **Qué está probado.** En Docker Desktop (Mac con procesador ARM): construir, arrancar, entrar por HTTPS, redes, copias y restauración. **Sin probar todavía**: un servidor Linux real, procesadores Intel o AMD, un dominio con certificado público y Maxun. Haz primero el paso 6 de la instalación, que lo prueba sin abrirlo a Internet.

## Qué se instala

| Servicio | Qué hace | Red pública |
|---|---|---|
| `caddy` | Recibe a los navegadores y pone el certificado HTTPS | 80 y 443 |
| `web` | Las pantallas | No |
| `api` | Datos y asistente | No |
| `worker` | Tareas en segundo plano: leer tiendas, tasas, avisos | No |
| `postgres` | Base de datos, PostgreSQL 18 | No |
| `copias` | Copia cifrada diaria, guarda 14 días | No |
| `migracion`, `rol-api`, `semilla` | Preparan la base, los permisos, las tasas y la cuenta dueña, y terminan | No |
| `semilla-mercado` | Carga los Excel de la competencia, los une con nuestros productos y termina | No |

Estos cuatro aparecen como «Exited (0)»: es lo correcto. Si falla uno de los tres primeros, `api` y `worker` no arrancan. Si falla `semilla-mercado`, la aplicación funciona sin esos datos.

## Qué hace falta

- Un servidor Linux con Docker Engine 28 o posterior y Docker Compose 2.24.4 o posterior (`docker compose version`). Con una versión anterior no uses esta guía: la clave de las copias y el archivo de desarrollo dependen de ella.
- 8 GB de memoria y 30 GB de disco libres; 12 GB de memoria o más si activas Maxun. Los límites de los contenedores suman unos 6 GB, aunque lo normal es gastar bastante menos: míralo con `docker stats`. El que más puede crecer es `worker`, que lee hasta 3 tiendas a la vez.
- Un nombre de dominio que apunte a la dirección del servidor.
- Los puertos 80 y 443 abiertos. Ningún otro, salvo el de SSH.
- La clave de la API de Claude de la empresa. Sin ella todo funciona menos el asistente.
- `git` y `openssl`, que casi todos los servidores ya traen.

## Con un solo programa

`deploy-vps.sh`, en la raíz del proyecto, hace todo lo de esta guía: comprueba el servidor, crea `.env` con claves nuevas, construye, arranca con los datos sembrados y comprueba que la web responde. Se puede repetir sin perder datos.

1. El repositorio es privado: el servidor necesita su propia llave, solo de lectura. Créala en el servidor y pega lo que muestra la segunda orden en GitHub, en el repositorio, «Settings → Deploy keys → Add deploy key», sin marcar «Allow write access»:

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/chismoso -N ''
   cat ~/.ssh/chismoso.pub
   ```

2. Descarga el proyecto:

   ```bash
   git clone -c core.sshCommand='ssh -i ~/.ssh/chismoso' git@github.com:<cuenta>/chismoso.git
   cd chismoso
   ```

3. Desde **tu equipo**, lleva los Excel de la competencia:

   ```bash
   scp *.xlsx persona@chismoso.example.com:chismoso/datos-iniciales/
   ```

4. En el servidor, instala. Pregunta el dominio, el correo, la clave de Claude y la cuenta dueña:

   ```bash
   bash deploy-vps.sh
   ```

| Orden | Para… |
|---|---|
| `bash deploy-vps.sh probar` | Verlo antes por un túnel, sin abrirlo a Internet |
| `bash deploy-vps.sh` | Instalar, o aplicar un cambio de `.env` |
| `bash deploy-vps.sh actualizar` | Copia de seguridad, versión nueva y arranque |
| `bash deploy-vps.sh estado` | Ver cómo está cada servicio |

Al terminar, guarda `BACKUP_KEY` y `CONTACTS_ENC_KEY` **fuera del servidor**. Los apartados siguientes explican lo mismo paso a paso.

## Primera instalación

1. Descarga el proyecto (la dirección te la da quien lo desarrolla), entra en su carpeta y crea el archivo de configuración:

   ```bash
   git clone <dirección del repositorio> chismoso
   cd chismoso
   cp infra/.env.example .env
   chmod 600 .env
   ```

2. Rellena `.env`. El propio archivo explica cada valor. Obligatorios: `DOMINIO`, `ACME_EMAIL`, `POSTGRES_PASSWORD`, `DB_API_PASSWORD`, `WEB_CLIENT_KEY`, `PLUGIN_CLIENT_KEY`, `AUTH_SECRET` y `BACKUP_KEY`. Genera una clave distinta para cada uno:

   ```bash
   openssl rand -hex 32
   ```

   Opcionales, y se pueden añadir después (cambia `.env` y ejecuta `docker compose up -d`):

   | Para… | Variables |
   |---|---|
   | Que funcione el asistente | `ANTHROPIC_API_KEY` |
   | Guardar contactos de la competencia, cifrados | `CONTACTS_ENC_KEY` y `CONTACTS_HMAC_KEY`, las dos y distintas, cada una de `openssl rand -base64 32` |
   | Leer la tienda TioDomin | `TIODOMIN_BASE_URL` y `TIODOMIN_BASE_CURRENCY`; `TIODOMIN_USER` y `TIODOMIN_PASSWORD`, juntas |
   | Leer tiendas que necesitan navegador | `MAXUN_*`, en `infra/maxun/README.md` |

   Para que arranque con datos:

   | Qué | Dónde |
   |---|---|
   | Persona dueña, que después invita a las demás | `SEED_OWNER_EMAIL` y `SEED_OWNER_PASSWORD`. Vacíos, `admin@gmail.com` y `12345678`: cámbiala nada más entrar |
   | Competencia | Los Excel, en la carpeta `datos-iniciales`. No vienen con el código: llévalos con `scp` y ejecuta `chmod 644 datos-iniciales/*.xlsx`. Exige `CONTACTS_ENC_KEY` y `CONTACTS_HMAC_KEY`: los teléfonos se guardan cifrados |
   | Nuestros productos | `TIODOMIN_BASE_URL` y `TIODOMIN_BASE_CURRENCY` |

3. Guarda `BACKUP_KEY` (y `CONTACTS_ENC_KEY`, si la usas) también **fuera del servidor**, en un gestor de contraseñas. Sin `BACKUP_KEY` las copias no se pueden abrir, y sin `CONTACTS_ENC_KEY` no se pueden leer los contactos.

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

   Cuando todo vaya bien, pon tu dominio en `.env` y abre 80 y 443 al público con:

   ```bash
   docker compose up -d
   ```

7. Comprueba que `api`, `worker`, `web`, `caddy`, `postgres` y `copias` salen como «healthy»:

   ```bash
   docker compose ps -a
   ```

8. Los datos se siembran solos en ese primer arranque. La competencia y los productos de TioDomin tardan unos minutos más; míralo con:

   ```bash
   docker compose logs -f semilla semilla-mercado
   ```

   Entra con la cuenta dueña y, si usaste la contraseña inicial, **cámbiala antes de nada** en «Tu cuenta → Cambiar mi contraseña»: cualquiera que lea esta guía la conoce. Repetir el arranque no la vuelve a poner.

9. Abre `https://chismoso.example.com` y entra. En Configuración, invita a las demás personas.

## Actualizar

Mientras se sustituyen los contenedores, la aplicación deja de responder unos minutos.

1. Haz una copia y apunta su nombre. Debe terminar con «Copia creada»:

   ```bash
   docker compose exec copias bash /opt/backup/backup.sh
   ```

2. Guarda la versión que funciona, por si hay que volver. Apunta lo que muestra la primera orden:

   ```bash
   git rev-parse --short HEAD
   for i in api web migraciones; do docker tag "chismoso-$i:local" "chismoso-$i:anterior"; done
   ```

3. Trae la versión nueva y constrúyela. La aplicación sigue en marcha mientras tanto:

   ```bash
   git pull --ff-only
   docker compose build
   ```

4. Mira si `infra/.env.example` trae variables nuevas y añádelas a `.env`:

   ```bash
   diff <(grep -oE '^[A-Z_]+=' infra/.env.example | sort) <(grep -oE '^[A-Z_]+=' .env | sort)
   ```

   Las líneas que empiezan por `<` faltan en tu `.env`. Solo salen nombres, nunca valores.

5. Arranca. Los cambios en la base y los permisos nuevos se aplican solos antes que la API:

   ```bash
   docker compose up -d
   ```

6. Comprueba que todo sale como «healthy» y entra en la aplicación:

   ```bash
   docker compose ps -a
   ```

## Volver a la versión anterior

Sirve si la versión nueva falla. Empieza por el caso 1.

**Caso 1. Solo el programa.** No se pierde ningún dato. Cambia el identificador por el que apuntaste en el paso 2 de «Actualizar»:

```bash
git checkout 1a2b3c4
ETIQUETA=anterior docker compose up -d
docker compose ps -a
```

Los cambios que la versión nueva hizo en la base se quedan. Normalmente la anterior los ignora, pero no siempre: si da errores, pasa al caso 2.

**Caso 2. También los datos.** Se pierde lo que se haya guardado desde la copia. Con la versión anterior ya puesta, sigue «Restaurar una copia» con la que hiciste antes de actualizar. En su paso 4 arranca con `ETIQUETA=anterior docker compose up -d`.

Mientras estés en la versión anterior, pon `ETIQUETA=anterior` delante de cada `docker compose up` y `docker compose run`. Para volver a la rama normal cuando haya una versión corregida: borra esa línea si la pusiste en `.env`, ejecuta `git checkout main` y repite «Actualizar» desde el paso 3.

## Si algo no arranca

```bash
docker compose ps -a
docker compose logs --tail 100 api
docker compose logs migracion rol-api semilla semilla-mercado
```

- **`rol-api`: «No existe el rol chismoso_api: aplica antes las migraciones».** `migracion` no ha creado los roles: mira su registro y comprueba que el código incluye la migración de roles.
- **`rol-api`: «Cannot find module … ensure-api-role.mjs».** Las imágenes son de una versión muy antigua: repite `docker compose build`.
- **`api` se reinicia y su registro dice «Contactos: …».** `CONTACTS_ENC_KEY` y `CONTACTS_HMAC_KEY` van las dos, distintas, cada una de `openssl rand -base64 32`; o vacías las dos.
- **«AUTH_SECRET falta o tiene menos de 32 caracteres».** Genera otra con `openssl rand -hex 32`.
- **`semilla-mercado` termina con error.** Su registro dice el motivo. La primera vez hacen falta los dos Excel, el de precios de la competencia y el de Revolico.
- **No hay certificado.** Revisa que el dominio apunte al servidor y que los puertos 80 y 443 estén abiertos: `docker compose logs caddy`.
- **El chat no responde.** Revisa que `ANTHROPIC_API_KEY` esté en `.env` y que `ASSISTANT_ENABLED` no sea `false`.
- **Una lectura de tienda falla siempre y las demás no.** Puede haberse quedado sin memoria. Mira `docker stats` mientras lee.

No compartas la salida de `docker compose config` ni de `docker inspect`: contienen las contraseñas.

## Parar y arrancar

```bash
docker compose stop
docker compose up -d
```

No se pierde nada: ni datos, ni archivos, ni sesiones abiertas. Si había una copia en marcha, la parada la espera (hasta 2 minutos). Al reiniciar el servidor, los servicios arrancan solos, salvo los que hayas parado tú.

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

**Comprobarlo todo con una sola orden.** Con Docker en marcha y 10 GB de disco libres:

```bash
bash infra/probar.sh
```

Construye, arranca, entra, revisa redes, memoria, copias y registros, para, actualiza y vuelve atrás. Tarda unos 20 minutos la primera vez. Termina con «Todo bien» o con el número de fallos. Usa claves inventadas y un proyecto aparte, `chismoso-prueba`: no toca una instalación que ya tengas ni otros proyectos, y al acabar borra lo suyo. Quedan las imágenes `chismoso-*:prueba` y la caché; para quitar la caché, `docker buildx rm chismoso-prueba`.

Si se cortó a medias, quita los restos con `bash infra/probar.sh --limpiar`.

**Usarlo con datos, en una sola orden.** Construye, aplica las migraciones, crea tu cuenta, las tasas, la competencia de los Excel y los productos de TioDomin. Se puede repetir sin duplicar nada:

```bash
bash infra/arrancar.sh "ruta/Precios de la competencia.xlsx" "ruta/Ofertas de Revolico.xlsx"
```

La primera vez crea `.env` con claves nuevas y pide el correo y la contraseña de la persona dueña. Pon la clave de Claude en `ANTHROPIC_API_KEY`, dentro de `.env`, y aplica el cambio con `docker compose up -d`. Copia los Excel a `datos-iniciales`. Usa un proyecto aparte, `chismoso-local`, y se entra en `https://localhost:8443`.

**Usarlo a mano.** Con `DOMINIO=localhost` en `.env`. Todo queda solo en `127.0.0.1`, y el navegador avisa del certificado porque es propio:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

## Lo que no debes ejecutar

`docker compose down -v` borra los volúmenes: la base, los adjuntos y las copias. Para parar sin perder nada, usa `docker compose stop`.

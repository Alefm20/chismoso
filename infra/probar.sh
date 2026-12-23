#!/usr/bin/env bash
# Prueba los contenedores de verdad en tu equipo: construye, arranca, entra, para,
# copia y restaura. Guía: docs/despliegue.md, «Probar en tu equipo».
#
#   bash infra/probar.sh                  todo, unos 15 minutos la primera vez
#   bash infra/probar.sh --sin-construir  con las imágenes de la última vez
#   bash infra/probar.sh --limpiar        solo quita lo que dejó una prueba cortada
#
# Usa siempre el proyecto «chismoso-prueba», con sus volúmenes, claves inventadas y
# puertos 14000, 15432, 18080 y 18443 de 127.0.0.1. No toca la instalación de verdad
# ni otros proyectos. Al acabar borra lo suyo, menos las imágenes chismoso-*:prueba.
# No usa la API de Claude ni abre tiendas. Hacen falta Docker, Compose 2.24.4 y openssl.
set -uo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." || exit 1

readonly P=chismoso-prueba
readonly SERVICIOS=(caddy web worker api copias rol-api migracion postgres)
readonly VOLUMENES=(pgdata adjuntos claude_sesiones copias caddy_data caddy_config)
readonly REDES=(entrada aplicacion datos salida maxun_puerta desarrollo cliente)
readonly CORREO=duena-prueba@example.com

# Uno a uno y por su nombre: nada que no sea de esta prueba.
limpiar() {
  local x
  docker rm -f "$P-cliente" >/dev/null 2>&1
  for x in $(docker ps -aq --filter "label=com.docker.compose.project=$P" --filter label=com.docker.compose.oneoff=True); do docker rm -f "$x" >/dev/null; done
  for x in "${SERVICIOS[@]}"; do docker rm -f "$P-$x-1" >/dev/null 2>&1; done
  for x in "${VOLUMENES[@]}"; do docker volume rm "${P}_$x" >/dev/null 2>&1; done
  for x in "${REDES[@]}"; do docker network rm "${P}_$x" >/dev/null 2>&1; done
  return 0
}

construir=1
case "${1:-}" in
  '') ;;
  --sin-construir) construir=0 ;;
  --limpiar) limpiar; echo "Limpio"; exit 0 ;;
  *) echo "Uso: bash infra/probar.sh [--sin-construir | --limpiar]" >&2; exit 2 ;;
esac

if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$P")$(docker volume ls -q --filter "label=com.docker.compose.project=$P")" ]; then
  echo "Hay restos de otra prueba. Quítalos con: bash infra/probar.sh --limpiar" >&2
  exit 1
fi

umask 077
TMP=$(mktemp -d) || exit 1
al_salir() {
  echo "Limpiando…"
  limpiar
  rm -f -- "$TMP/env" "$TMP/salida"
  rmdir -- "$TMP"
}
trap al_salir EXIT
trap 'exit 130' INT TERM

clave() { openssl rand -hex 32; }
cat >"$TMP/env" <<FIN
DOMINIO=localhost
ACME_EMAIL=$CORREO
POSTGRES_PASSWORD=$(clave)
DB_API_PASSWORD=$(clave)
WEB_CLIENT_KEY=$(clave)
PLUGIN_CLIENT_KEY=$(clave)
AUTH_SECRET=$(clave)
BACKUP_KEY=$(clave)
ETIQUETA=prueba
POSTGRES_HOST_PORT=15432
API_HOST_PORT=14000
CADDY_HTTP_PORT=18080
CADDY_HTTPS_PORT=18443
FIN
PROBAR_CLAVE=$(openssl rand -hex 12)

# Con el entorno vacío: ni tu .env ni las variables de tu terminal entran en la prueba.
limpio() { env -i PATH="$PATH" HOME="$HOME" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} ${BUILDX_BUILDER:+BUILDX_BUILDER="$BUILDX_BUILDER"} "$@"; }
dc() { limpio docker compose -p "$P" --env-file "$TMP/env" -f docker-compose.yml -f docker-compose.dev.yml "$@"; }

fallos=0
bien() { echo "bien   $*"; }
mal() { echo "FALLO  $*"; fallos=$((fallos + 1)); }
comprobar() { # comprobar <texto> <orden…>
  local texto=$1
  shift
  if "$@" >"$TMP/salida" 2>&1; then bien "$texto"; else mal "$texto"; tail -5 "$TMP/salida" | cut -c1-300; fi
}
falla() { ! "$@"; }
titulo() { echo; echo "== $* ($(date +%T))"; }
salud() { docker inspect "$P-$1-1" --format '{{.State.Health.Status}}' 2>/dev/null; }
esperar_salud() { # esperar_salud <servicio> <estado> <segundos>
  local fin=$((SECONDS + $3))
  until [ "$(salud "$1")" = "$2" ]; do
    [ "$SECONDS" -lt "$fin" ] || return 1
    sleep 2
  done
}
todos_sanos() {
  local s
  for s in postgres api worker web caddy copias; do esperar_salud "$s" healthy 180 || { echo "$s: $(salud "$s")"; return 1; }; done
}
sql() { dc exec -T postgres psql -U chismoso -d "${2:-chismoso}" -At -v ON_ERROR_STOP=1 -c "$1"; }
dentro() { PROBAR_CLAVE=$PROBAR_CLAVE docker exec -i -e PROBAR_CLAVE "$P-api-1" node --input-type=module - "$1" "$CORREO" <infra/probar/dentro.mjs; }
cliente() { # cliente <última cifra de su IP> <prueba> [datos…]
  local ip=203.0.113.$1
  shift
  PROBAR_CLAVE=$PROBAR_CLAVE docker run --rm -i --name "$P-cliente" --network "${P}_cliente" --ip "$ip" \
    -e PROBAR_CLAVE -e CORREO="$CORREO" -e SITIO=localhost:18443 -e CADDY="$P-caddy-1" \
    -v "$PWD/infra/probar/cliente.mjs:/tmp/cliente.mjs:ro" chismoso-api:prueba node /tmp/cliente.mjs "$@"
}
anotar() { # las líneas «bien» y «FALLO» de un programa de infra/probar
  "$@" >"$TMP/salida" 2>&1 || true
  cut -c1-300 "$TMP/salida"
  fallos=$((fallos + $(grep -c '^FALLO' "$TMP/salida")))
  grep -qE '^(bien|FALLO)' "$TMP/salida" || mal "no ha respondido: $*"
}

titulo "1. Configuración"
publicos=$(limpio docker compose -p "$P" --env-file "$TMP/env" -f docker-compose.yml config |
  awk '/^[a-z]/ { zona = $1 } zona == "services:" && /^  [a-z]/ { s = $1 } zona == "services:" && /published:/ { print s }' | sort -u)
comprobar "en el servidor solo caddy publica puertos" [ "$publicos" = "caddy:" ]
dc config >"$TMP/salida" || exit 1
comprobar "volúmenes y redes propios de la prueba" falla grep -qE '^    name: (chismoso_|[^c])' "$TMP/salida"

if [ "$construir" = 1 ]; then
  titulo "2. Construir, de una en una"
  for s in migracion api web; do
    a=$SECONDS
    dc build "$s" >"$TMP/salida" 2>&1 || { mal "construir $s"; tail -20 "$TMP/salida"; exit 1; }
    bien "$s construida en $((SECONDS - a)) s"
  done
fi
for i in api migraciones web; do
  comprobar "imagen $i ($(docker image ls "chismoso-$i:prueba" --format '{{.Size}}')): usuario node" \
    [ "$(docker image inspect "chismoso-$i:prueba" --format '{{.Config.User}}')" = node ]
  ajenos=$(docker run --rm --name "$P-cliente" --network none --entrypoint find "chismoso-$i:prueba" /app -name node_modules -prune -o \
    \( -name '.env*' -o -name .devkernel -o -name '*.spec.*' -o -name '*.test.*' -o -name '.npmrc' -o -name '*.key' \) -print)
  comprobar "imagen $i: sin .env, .devkernel ni pruebas" [ -z "$ajenos" ]
done

titulo "3. Arrancar desde cero"
a=$SECONDS
dc up -d >"$TMP/salida" 2>&1 || { mal "arrancar"; tail -20 "$TMP/salida"; dc logs --tail 30 migracion rol-api api; exit 1; }
comprobar "todo sano" todos_sanos
echo "       en $((SECONDS - a)) s"
sembrar() { dc run --rm -T ${1:+-e SEED_OWNER_EMAIL="$1" -e SEED_OWNER_PASSWORD="$2"} migracion npm run db:seed; }
comprobar "la semilla crea a la persona dueña" sembrar "$CORREO" "$PROBAR_CLAVE"
comprobar "repetir el arranque no rompe nada" dc up -d
anotar dentro base
anotar dentro claude

titulo "4. Entrar por Caddy y redes"
docker network create --internal --subnet 203.0.113.0/24 "${P}_cliente" >/dev/null || exit 1
docker network connect "${P}_cliente" "$P-caddy-1" || exit 1
anotar cliente 50 recorrido
echo "       La IP de quien entra: 5 fallos por minuto bloquean a esa IP, diga lo que diga."
anotar cliente 60 intentos ip-prueba@example.com 6 rate_limited 9.9.9.N
anotar cliente 61 intentos ip-prueba@example.com 1 credentials 203.0.113.60
puerto() { dc exec -T "$1" node -e "const s=require('net').connect({host:'$2',port:$3,timeout:4000});s.on('connect',()=>process.exit(0)).on('error',()=>process.exit(1)).on('timeout',()=>process.exit(1))"; }
comprobar "la web llega a la API" puerto web api 4000
comprobar "la web no llega a la base" falla puerto web postgres 5432
comprobar "caddy no llega a la API" falla dc exec -T caddy nc -z -w 3 api 4000
comprobar "copias no sale a Internet" falla dc exec -T copias timeout 5 bash -c '</dev/tcp/1.1.1.1/443'

titulo "5. Excel dentro del contenedor"
anotar dentro excel

titulo "6. Copia y restauración"
comprobar "la clave de las copias solo la lee postgres" [ "$(dc exec -T copias stat -c '%U %a' /run/secrets/backup_key)" = "postgres 400" ]
comprobar "copia cifrada" dc exec -T copias bash /opt/backup/backup.sh
copia=$(dc exec -T copias sh -c 'ls /var/lib/postgresql/*.dump.enc | tail -1' | tr -d '\r')
sql 'CREATE DATABASE prueba_restaurada' postgres >/dev/null
comprobar "se restaura en una base vacía con las mismas filas" dc exec -T copias bash /opt/backup/restore.sh "$copia" prueba_restaurada
grep '^public.user ' "$TMP/salida" | awk '{ print "       personas: " $2 " en la copia, " $3 " restauradas" }'

titulo "7. Trabajador parado de verdad (unos 5 minutos)"
trabajador=$(dc exec -T worker sh -c 'for p in /proc/[0-9]*; do [ "$(tr "\0" " " <$p/cmdline)" = "node dist/worker.js " ] && echo ${p#/proc/}; done' | head -1)
dc exec -T worker sh -c "kill -STOP $trabajador"
comprobar "su salud pasa a mala" esperar_salud worker unhealthy 420
dc exec -T worker sh -c "kill -CONT $trabajador"
comprobar "se recupera al seguir" esperar_salud worker healthy 180

titulo "8. Parar, arrancar y actualizar"
adjunto=$(dentro adjuntar)
cookie=$(cliente 70 abrir)
filas() { sql 'SELECT (SELECT count(*) FROM "user"), (SELECT count(*) FROM audit_log), (SELECT count(*) FROM _prisma_migrations)'; }
antes=$(filas)
dc stop >"$TMP/salida" 2>&1
for s in postgres:0 api:143 worker:143 web:143 caddy:0 copias:0; do
  comprobar "${s%:*} se para sin que lo corten" [ "$(docker inspect "$P-${s%:*}-1" --format '{{.State.ExitCode}}')" = "${s#*:}" ]
done
comprobar "arranca otra vez" dc up -d
comprobar "todo sano" todos_sanos
comprobar "mismos datos ($antes)" [ "$(filas)" = "$antes" ]
comprobar "el archivo adjunto sigue" dc exec -T api test -s "$adjunto"
anotar cliente 71 seguir "$cookie"
# Como si la versión nueva trajera una migración y un permiso que la base no tiene.
sql "DELETE FROM role_permission WHERE permission_id = (SELECT id FROM permission WHERE key = 'tasas.ver'); DELETE FROM permission WHERE key = 'tasas.ver'" >/dev/null
comprobar "actualizar: contenedores nuevos" dc up -d --force-recreate
comprobar "todo sano" todos_sanos
comprobar "la semilla repone los permisos sin tocar a las personas" sembrar
comprobar "permiso repuesto y mismos datos" [ "$(sql "SELECT count(*) FROM permission WHERE key = 'tasas.ver'") $(filas)" = "1 $antes" ]
comprobar "el archivo adjunto sigue" dc exec -T api test -s "$adjunto"

titulo "9. Registros"
dc stop web >/dev/null 2>&1
for ruta in '/invitacion?token=TOKENDEPRUEBA' '/recuperar/confirmar?a=1&Token=TOKENDEPRUEBA' '/auth/invitations/TOKENDEPRUEBA' '/invitacion%3Ftoken=TOKENDEPRUEBA'; do
  curl -sk -o /dev/null -e 'https://localhost/invitacion?token=TOKENDEPRUEBA' -b '__Secure-authjs.session-token=TOKENDEPRUEBA' "https://localhost:18443$ruta"
done
dc logs --no-color >"$TMP/salida" 2>&1
comprobar "Caddy anota los errores sin el token" grep -q '"uri":"/invitacion?OCULTO"' "$TMP/salida"
comprobar "ningún token en los registros" falla grep -q TOKENDEPRUEBA "$TMP/salida"
secretos=0
while IFS= read -r v; do
  if grep -qF -- "$v" "$TMP/salida"; then secretos=$((secretos + 1)); fi
done < <(grep -E '(PASSWORD|KEY|SECRET)=' "$TMP/env" | cut -d= -f2; echo "$PROBAR_CLAVE")
comprobar "ninguna contraseña ni clave en los registros" [ "$secretos" = 0 ]

echo
if [ "$fallos" = 0 ]; then echo "Todo bien"; else echo "Fallos: $fallos"; exit 1; fi

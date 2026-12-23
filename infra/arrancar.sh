#!/usr/bin/env bash
# Deja Chismoso en marcha en tu equipo y con datos: construye, aplica las migraciones,
# crea a la persona dueña, las tasas, la competencia de los Excel y los productos de
# TioDomin. Se puede repetir: no duplica nada ni cambia la contraseña.
#
#   bash infra/arrancar.sh [archivo.xlsx…]
#
# La primera vez crea .env con claves nuevas. La de Claude la pones tú en
# ANTHROPIC_API_KEY: sin ella funciona todo menos el asistente.
# Los Excel se copian a una carpeta temporal que se borra al acabar: no quedan en las
# imágenes ni en los volúmenes.
set -euo pipefail

error() { echo "ERROR: $*" >&2; exit 1; }
paso() { echo; echo "== $*"; }

EXCEL=()
for f in "$@"; do
  [ -f "$f" ] || error "no existe el archivo: $f"
  case "$f" in *.xlsx) ;; *) error "no es un .xlsx: $f" ;; esac
  EXCEL+=("$(cd -- "$(dirname -- "$f")" && pwd)/$(basename -- "$f")")
done
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
docker info >/dev/null 2>&1 || error "Docker no está en marcha: ábrelo y repite la orden"

if [ ! -e .env ]; then
  paso "Creo .env con claves nuevas"
  hex() { openssl rand -hex 32; }
  (
    umask 077
    cat >.env <<FIN
# Prueba en este equipo. No se versiona. Todas las variables: infra/.env.example
COMPOSE_PROJECT_NAME=chismoso-local
COMPOSE_FILE=docker-compose.yml:docker-compose.dev.yml
ETIQUETA=mvp-local

# --- PON AQUÍ LA CLAVE DE CLAUDE, sin comillas ---
ANTHROPIC_API_KEY=

DOMINIO=localhost
ACME_EMAIL=local@example.com
CADDY_HTTP_PORT=8080
CADDY_HTTPS_PORT=8443
API_HOST_PORT=14001
POSTGRES_HOST_PORT=55433
POSTGRES_PASSWORD=$(hex)
DB_API_PASSWORD=$(hex)
WEB_CLIENT_KEY=$(hex)
PLUGIN_CLIENT_KEY=$(hex)
AUTH_SECRET=$(hex)
BACKUP_KEY=$(hex)
CONTACTS_ENC_KEY=$(openssl rand -base64 32)
CONTACTS_HMAC_KEY=$(openssl rand -base64 32)
TIODOMIN_BASE_URL=https://api.tiodomin.com
TIODOMIN_BASE_CURRENCY=USD
FIN
  )
fi
valor() { sed -n "s/^$1=//p" .env | tail -1; }
# Esta orden es para probar en local: en un servidor se sigue docs/despliegue.md.
[ "$(valor DOMINIO)" = localhost ] || error "DOMINIO no es localhost: en un servidor sigue docs/despliegue.md"
case "$(valor COMPOSE_FILE)" in *docker-compose.dev.yml*) ;; *) error "falta COMPOSE_FILE=docker-compose.yml:docker-compose.dev.yml en .env" ;; esac
docker compose config --quiet

sql() { docker compose exec -T postgres psql -U "$(valor POSTGRES_USER | grep . || echo chismoso)" -d "$(valor POSTGRES_DB | grep . || echo chismoso)" -At -v ON_ERROR_STOP=1 -c "$1"; }

paso "Construyo las imágenes (la primera vez, varios minutos)"
docker compose build

paso "Arranco y aplico las migraciones"
docker compose up -d --wait --wait-timeout 300 api worker web caddy

paso "Datos de partida"
if [ "$(sql 'SELECT count(*) FROM membership')" = 0 ]; then
  if [ -z "${SEED_OWNER_EMAIL:-}" ]; then read -r -p "Correo de la persona dueña: " SEED_OWNER_EMAIL; fi
  if [ -z "${SEED_OWNER_PASSWORD:-}" ]; then
    read -r -s -p "Contraseña (de 8 a 200 caracteres): " SEED_OWNER_PASSWORD
    echo
  fi
  export SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
  docker compose run --rm -T -e SEED_OWNER_EMAIL -e SEED_OWNER_PASSWORD migracion npm run --silent db:seed </dev/null
  unset SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
else
  docker compose run --rm -T migracion npm run --silent db:seed </dev/null
fi

if [ "${#EXCEL[@]}" -gt 0 ]; then
  TMP=$(mktemp -d)
  trap 'rm -rf -- "$TMP"' EXIT
  n=0
  for f in "${EXCEL[@]}"; do
    n=$((n + 1))
    cp -- "$f" "$TMP/$n.xlsx"
  done
  # El contenedor entra con otro usuario: solo lectura para todos mientras dura.
  chmod 755 "$TMP"
  chmod 644 "$TMP"/*.xlsx
fi
competencia() { docker compose run --rm -T --no-deps -v "$TMP:/excel:ro" api node dist/seed-market.js /excel </dev/null; }
if [ "${#EXCEL[@]}" -gt 0 ]; then
  paso "Competencia"
  competencia
fi

if [ -n "$(valor TIODOMIN_BASE_URL)" ]; then
  paso "Productos de TioDomin (unos 5 minutos la primera vez)"
  fin=$((SECONDS + 900))
  until [ "$(sql "SELECT count(*) FROM store_sync_run WHERE status <> 'EN_CURSO'")" != 0 ] && [ "$(sql "SELECT count(*) FROM store_sync_run WHERE status = 'EN_CURSO'")" = 0 ]; do
    [ "$SECONDS" -lt "$fin" ] || error "la lectura no ha terminado en 15 minutos. Míralo en Configuración, Conexión TioDomin"
    sleep 5
  done
  estado=$(sql 'SELECT status FROM store_sync_run ORDER BY started_at DESC LIMIT 1')
  echo "Última lectura: $estado. Productos nuestros: $(sql 'SELECT count(*) FROM tenant_product WHERE archived_at IS NULL')"
  [ "$estado" = COMPLETADA ] || echo "AVISO: la tienda no se pudo leer entera; se repite sola mañana o desde Configuración" >&2
  if [ "${#EXCEL[@]}" -gt 0 ]; then
    paso "Uno nuestros productos con los de la competencia"
    competencia
  fi
fi

paso "Listo: https://localhost:$(valor CADDY_HTTPS_PORT | grep . || echo 443)"
echo "El navegador avisa del certificado porque es propio de este equipo."
[ -n "$(valor ANTHROPIC_API_KEY)" ] || echo "Falta ANTHROPIC_API_KEY en $PWD/.env: el asistente no contestará. Al ponerla, repite: docker compose up -d"

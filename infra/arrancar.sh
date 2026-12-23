#!/usr/bin/env bash
# Deja Chismoso en marcha en tu equipo y con datos: construye, aplica las migraciones,
# crea a la persona dueña, las tasas, la competencia de los Excel y los productos de
# TioDomin. Se puede repetir: no duplica nada ni cambia la contraseña.
#
#   bash infra/arrancar.sh [archivo.xlsx…]
#
# La primera vez crea .env con claves nuevas. La de Claude la pones tú en
# ANTHROPIC_API_KEY: sin ella funciona todo menos el asistente.
# Los Excel se copian a datos-iniciales, que Git ignora. Todo lo demás lo hace Compose:
# en un servidor basta «docker compose up -d» (docs/despliegue.md).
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

# Los mismos Excel con otro nombre no se cargan dos veces: se reconocen por su contenido.
for f in "${EXCEL[@]+"${EXCEL[@]}"}"; do
  destino="datos-iniciales/$(basename -- "$f")"
  [ "$f" -ef "$destino" ] || cp -- "$f" "$destino"
  chmod 644 "$destino"
done

paso "Arranco: migraciones, cuenta, tasas y aplicación"
docker compose up -d --wait --wait-timeout 120 postgres
if [ "$(sql "SELECT to_regclass('public.membership') IS NOT NULL")" = f ] || [ "$(sql 'SELECT count(*) FROM membership')" = 0 ]; then
  [ -n "${SEED_OWNER_EMAIL:-$(valor SEED_OWNER_EMAIL)}" ] || { read -r -p "Correo de la persona dueña: " SEED_OWNER_EMAIL; export SEED_OWNER_EMAIL; }
  [ -n "${SEED_OWNER_PASSWORD:-$(valor SEED_OWNER_PASSWORD)}" ] || {
    read -r -s -p "Contraseña (de 8 a 200 caracteres): " SEED_OWNER_PASSWORD
    echo
    export SEED_OWNER_PASSWORD
  }
fi
docker compose up -d --wait --wait-timeout 300 api worker web caddy
# La contraseña no se queda en la configuración de un contenedor parado.
unset SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
docker compose rm -f semilla >/dev/null

paso "Competencia y productos de TioDomin (unos 5 minutos la primera vez)"
docker compose up -d --no-deps semilla-mercado copias
codigo=$(docker wait "$(docker compose ps -aq semilla-mercado)")
docker compose logs --no-log-prefix semilla-mercado
[ "$codigo" = 0 ] || error "la carga de la competencia ha fallado: repite la orden"

paso "Listo: https://localhost:$(valor CADDY_HTTPS_PORT | grep . || echo 443)"
echo "El navegador avisa del certificado porque es propio de este equipo."
[ -n "$(valor ANTHROPIC_API_KEY)" ] || echo "Falta ANTHROPIC_API_KEY en $PWD/.env: el asistente no contestará. Al ponerla, repite: docker compose up -d"

#!/usr/bin/env bash
# Instala o actualiza Chismoso en un servidor Linux. Guía: docs/despliegue.md
#
#   bash deploy-vps.sh             instala, o vuelve a aplicar la configuración
#   bash deploy-vps.sh probar      lo arranca sin abrirlo a Internet, para verlo por un túnel
#   bash deploy-vps.sh actualizar  copia de seguridad, versión nueva y arranque
#   bash deploy-vps.sh estado      cómo está todo
#
# La primera vez pregunta el dominio, el correo, la cuenta dueña y la clave de Claude, y
# crea .env con claves nuevas. Se puede repetir: no borra datos ni cambia contraseñas.
# Antes, lleva los Excel de la competencia a datos-iniciales: no vienen con el código.
set -euo pipefail

error() { echo "ERROR: $*" >&2; exit 1; }
aviso() { echo "AVISO: $*" >&2; }
paso() { echo; echo "== $*"; }
seguir() { # seguir <pregunta>
  local r
  read -r -p "$1 [s/N] " r || return 1
  case "$r" in s | S | si | SI | sí | Sí) ;; *) return 1 ;; esac
}

leer() { # leer <variable> <pregunta> [-s]: sin nadie que conteste, se para
  read -r ${3:-} -p "$2" "$1" || { echo; error "hace falta contestar: ejecútalo en una terminal"; }
  [ -z "${3:-}" ] || echo
}

orden=${1:-instalar}
case "$orden" in instalar | probar | actualizar | estado) ;; *) sed -n '2,8p' "$0"; exit 2 ;; esac
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

valor() { [ ! -f .env ] || sed -n "s/^$1=//p" .env | tail -1; }
# Con órdenes internas de bash: el valor no aparece en la lista de procesos.
poner() { # poner <variable> <valor>
  local linea hecho=0 nuevo
  nuevo=$(umask 077; mktemp .env.XXXXXX)
  while IFS= read -r linea || [ -n "$linea" ]; do
    case "$linea" in
      "$1="*) printf '%s=%s\n' "$1" "$2"; hecho=1 ;;
      *) printf '%s\n' "$linea" ;;
    esac
  done <.env >"$nuevo"
  [ "$hecho" = 1 ] || printf '%s=%s\n' "$1" "$2" >>"$nuevo"
  mv -- "$nuevo" .env
}
# Compose interpreta estos signos dentro de .env.
simple() { case "$1" in '' | *[\$\"\'\\\#\`[:space:]]*) return 1 ;; esac; }
es_correo() { simple "$1" && [[ "$1" == *@*.* ]]; }

paso "Compruebo el servidor"
[ "$(uname -s)" = Linux ] || error "esto es para un servidor Linux; en tu equipo usa: bash infra/arrancar.sh"
for x in git openssl curl; do command -v "$x" >/dev/null || error "falta $x: instálalo y repite"; done
if ! command -v docker >/dev/null; then
  echo "Docker no está instalado. Puedo instalarlo con el programa oficial, https://get.docker.com"
  [ "$(id -u)" = 0 ] || error "para instalarlo entra como root, o instálalo tú: https://docs.docker.com/engine/install/"
  seguir "¿Lo instalo?" || error "sin Docker no se puede seguir"
  instalador=$(mktemp)
  curl -fsSL https://get.docker.com -o "$instalador"
  sh "$instalador"
  rm -f -- "$instalador"
fi
docker info >/dev/null 2>&1 || error "Docker no responde: arráncalo, o repite con un usuario que pueda usarlo (root o del grupo docker)"
version=$(docker compose version --short 2>/dev/null | sed 's/^v//; s/[-+].*//') || true
[ -n "$version" ] || error "falta Docker Compose 2.24.4 o posterior"
[ "$(printf '%s\n' 2.24.4 "$version" | sort -V | head -1)" = 2.24.4 ] || error "Docker Compose $version es antiguo: hace falta 2.24.4 o posterior"

if [ "$orden" = estado ]; then
  docker compose ps -a
  exit 0
fi

existe() { [ -n "$(docker compose ps -aq "$1" 2>/dev/null)" ]; }
instalado=0
if [ -f .env ] && existe postgres; then instalado=1; fi

memoria=$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
libre=$(df -Pk . | awk 'NR == 2 { print int($4 / 1048576) }')
echo "Memoria: $memoria MB. Disco libre: $libre GB."
[ "$libre" -ge 10 ] || error "hacen falta al menos 10 GB libres para construir"
[ "$memoria" -ge 7500 ] || aviso "se recomiendan 8 GB de memoria"
[ "$instalado" = 1 ] || [ "$libre" -ge 30 ] || aviso "se recomiendan 30 GB libres"

if [ "$orden" = actualizar ]; then
  [ "$instalado" = 1 ] || error "todavía no está instalado: bash deploy-vps.sh"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || error "hay archivos del proyecto cambiados en el servidor: git status"
  paso "Copia de seguridad"
  docker compose exec -T copias bash /opt/backup/backup.sh </dev/null || error "la copia ha fallado: no actualizo"
  paso "Traigo la versión nueva"
  echo "Versión actual, por si hay que volver: $(git rev-parse --short HEAD)"
  etiqueta=$(valor ETIQUETA)
  for i in api web migraciones; do docker tag "chismoso-$i:${etiqueta:-local}" "chismoso-$i:anterior"; done
  git pull --ff-only
  # Este mismo archivo puede haber cambiado.
  exec bash deploy-vps.sh instalar
fi

if [ ! -f .env ]; then
  paso "Configuración"
  until leer dominio "Dominio, sin https:// (ejemplo: chismoso.example.com): "; [[ "$dominio" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; do echo "No parece un dominio."; done
  until leer correo "Correo para los avisos del certificado: "; es_correo "$correo"; do echo "No parece un correo."; done
  leer claude "Clave de la API de Claude (no se ve al pegarla; vacía, sin asistente): " -s
  [ -z "$claude" ] || simple "$claude" || error "esa clave tiene signos que no valen"
  # Se rellena aparte: si se corta a medias, no queda un .env incompleto.
  (umask 077; cp infra/.env.example .env.nuevo && chmod 600 .env.nuevo && mv .env.nuevo .env)
  trap 'rm -f .env; echo "Configuración a medias: no he guardado .env" >&2' EXIT
  poner DOMINIO "$dominio"
  poner ACME_EMAIL "$correo"
  poner ANTHROPIC_API_KEY "$claude"
  for x in POSTGRES_PASSWORD DB_API_PASSWORD WEB_CLIENT_KEY PLUGIN_CLIENT_KEY AUTH_SECRET BACKUP_KEY; do poner "$x" "$(openssl rand -hex 32)"; done
  for x in CONTACTS_ENC_KEY CONTACTS_HMAC_KEY; do poner "$x" "$(openssl rand -base64 32)"; done
  poner TIODOMIN_BASE_URL https://api.tiodomin.com
  poner TIODOMIN_BASE_CURRENCY USD
  trap - EXIT
  unset claude
  echo "Creado .env con claves nuevas, solo legible por ti."
fi
chmod 600 .env
faltan=$(comm -23 <(grep -oE '^[A-Z_]+=' infra/.env.example | sort -u) <(grep -oE '^[A-Z_]+=' .env | sort -u) | tr -d '=' | tr '\n' ' ')
[ -z "$faltan" ] || aviso "variables nuevas que no están en tu .env (mira infra/.env.example): $faltan"

DC=(docker compose)
if [ "$orden" = probar ]; then
  # Mandan sobre .env solo en esta orden. Todo queda en 127.0.0.1.
  export DOMINIO=localhost CADDY_HTTP_PORT=${CADDY_HTTP_PORT:-8080} CADDY_HTTPS_PORT=${CADDY_HTTPS_PORT:-8443}
  DC=(docker compose -f docker-compose.yml -f docker-compose.dev.yml)
  url=https://localhost:$CADDY_HTTPS_PORT
else
  dominio=$(valor DOMINIO)
  url=https://$dominio
  suyas=$(hostname -I 2>/dev/null || true)
  apunta=$(getent ahosts "$dominio" | awk '{ print $1 }' | sort -u | tr '\n' ' ' || true)
  coincide=0
  for ip in $apunta; do case " $suyas " in *" $ip "*) coincide=1 ;; esac; done
  if [ "$coincide" = 0 ]; then
    aviso "$dominio apunta a: ${apunta:-ninguna dirección}. Este servidor tiene: $suyas"
    echo "Es normal si tu proveedor usa una IP pública aparte. Si el dominio aún no apunta aquí, no habrá certificado."
    seguir "¿Sigo?" || exit 1
  fi
  if ! existe caddy && command -v ss >/dev/null; then
    ocupados=$(ss -Hltn | awk '{ print $4 }' | grep -E ':(80|443)$' || true)
    [ -z "$ocupados" ] || error "otro programa usa el puerto 80 o el 443: $(tr '\n' ' ' <<<"$ocupados")"
  fi
fi
"${DC[@]}" config --quiet

shopt -s nullglob
excel=(datos-iniciales/*.xlsx)
if [ "${#excel[@]}" -gt 0 ]; then
  chmod 644 "${excel[@]}"
elif [ "$instalado" = 0 ]; then
  aviso "no hay Excel en datos-iniciales: no se cargará la competencia. Desde tu equipo:"
  echo "  scp *.xlsx usuario@servidor:$PWD/datos-iniciales/"
  seguir "¿Sigo sin ellos? (puedes llevarlos después y repetir esta orden)" || exit 1
fi

paso "Construyo las imágenes (la primera vez, varios minutos)"
"${DC[@]}" build

paso "Arranco: migraciones, permisos, tasas y aplicación"
"${DC[@]}" up -d --wait --wait-timeout 180 postgres
# Sin /dev/null, «exec -T» se queda con lo que se teclea para las preguntas siguientes.
sql() { "${DC[@]}" exec -T postgres psql -U "$(valor POSTGRES_USER)" -d "$(valor POSTGRES_DB)" -At -v ON_ERROR_STOP=1 -c "$1" </dev/null; }
if [ "$(sql "SELECT to_regclass('public.membership') IS NOT NULL")" = f ] || [ "$(sql 'SELECT count(*) FROM membership')" = 0 ]; then
  # No se guardan en .env: solo hacen falta esta vez.
  if [ -z "$(valor SEED_OWNER_EMAIL)" ]; then
    until leer SEED_OWNER_EMAIL "Correo de la persona dueña [admin@gmail.com]: "; SEED_OWNER_EMAIL=${SEED_OWNER_EMAIL:-admin@gmail.com}; es_correo "$SEED_OWNER_EMAIL"; do echo "No parece un correo."; done
    while :; do
      leer SEED_OWNER_PASSWORD "Contraseña, de 8 a 200 caracteres (vacía, 12345678): " -s
      if [ -z "$SEED_OWNER_PASSWORD" ]; then
        SEED_OWNER_PASSWORD=12345678
        inicial=1
        break
      fi
      leer repetida "Repítela: " -s
      if [ "$SEED_OWNER_PASSWORD" != "$repetida" ]; then echo "No coinciden."
      elif [ "${#SEED_OWNER_PASSWORD}" -lt 8 ] || [ "${#SEED_OWNER_PASSWORD}" -gt 200 ]; then echo "Debe tener de 8 a 200 caracteres."
      else break; fi
    done
    unset repetida
    export SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
  fi
fi
if ! "${DC[@]}" up -d --wait --wait-timeout 420 api worker web caddy; then
  "${DC[@]}" ps -a
  "${DC[@]}" logs --tail 30 migracion rol-api semilla api
  error "no ha arrancado todo; mira «Si algo no arranca» en docs/despliegue.md"
fi
# La contraseña no se queda en la configuración de un contenedor parado.
unset SEED_OWNER_EMAIL SEED_OWNER_PASSWORD
"${DC[@]}" rm -f semilla >/dev/null

paso "Competencia y productos de TioDomin (unos minutos la primera vez)"
"${DC[@]}" up -d --no-deps semilla-mercado copias
codigo=$(docker wait "$("${DC[@]}" ps -aq semilla-mercado)")
"${DC[@]}" logs --no-log-prefix --tail 30 semilla-mercado
[ "$codigo" = 0 ] || aviso "la carga de la competencia no ha terminado bien. La aplicación funciona; corrige lo que diga arriba y repite: bash deploy-vps.sh"

paso "Compruebo la web"
opciones=(-fsS -o /dev/null --max-time 10 --retry 12 --retry-delay 5 --retry-all-errors)
[ "$orden" != probar ] || opciones+=(-k)
if curl "${opciones[@]}" "$url/login" 2>/dev/null; then
  echo "Responde: $url"
else
  "${DC[@]}" logs --tail 15 caddy
  error "$url no responde. Revisa que el dominio apunte aquí y que los puertos 80 y 443 estén abiertos también en el panel del proveedor"
fi

paso "Listo"
[ -z "${inicial:-}" ] || aviso "la contraseña inicial es 12345678 y la conoce cualquiera que vea el proyecto: entra y cámbiala ya, en «Tu cuenta»"
if [ "$orden" = probar ]; then
  echo "Solo se ve desde el propio servidor. En tu equipo, abre un túnel y entra en $url"
  echo "(el navegador avisa del certificado, porque es propio):"
  echo "  ssh -L $CADDY_HTTPS_PORT:127.0.0.1:$CADDY_HTTPS_PORT usuario@servidor"
  echo "Para abrirlo a Internet con tu dominio: bash deploy-vps.sh"
fi
[ -n "$(valor ANTHROPIC_API_KEY)" ] || echo "Falta ANTHROPIC_API_KEY en .env: el asistente no contestará. Ponla y repite esta orden."
echo "Guarda FUERA del servidor BACKUP_KEY y CONTACTS_ENC_KEY, que están en $PWD/.env:"
echo "sin ellas no se recuperan las copias ni los contactos."

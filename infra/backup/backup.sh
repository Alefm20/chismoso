#!/usr/bin/env bash
# Copia diaria cifrada de una base. Al terminar bien, borra las copias de esa
# misma base con más de 14 días; si algo falla, no borra ninguna.
#
#   BACKUP_DB        nombre de la base
#   BACKUP_DIR       carpeta de las copias: ruta absoluta que ya exista
#   BACKUP_KEY_FILE  archivo con la clave (chmod 600), o BACKUP_KEY con su valor.
#                    Se crea con `openssl rand -base64 48`. Guárdala también fuera
#                    del servidor: sin ella las copias no se pueden abrir.
#   PG_BIN           carpeta de pg_dump, si el del PATH no es de la versión del servidor
#
# La conexión usa las variables de PostgreSQL (PGHOST, PGPORT, PGUSER, PGPASSFILE…).
# El usuario debe ver todas las filas (dueño superusuario o con BYPASSRLS); si no,
# pg_dump se detiene. No se copian los roles ni los permisos sobre la propia base.
#
# Cada día a las 03:15, en cron:  15 3 * * * /ruta/con/variables-y-backup.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

readonly DIAS=14

validar_base "${BACKUP_DB:-}"
[[ ${BACKUP_DIR:-} == /* ]] || error "BACKUP_DIR debe ser una ruta absoluta"
CARPETA=$(cd -- "$BACKUP_DIR" 2>/dev/null && pwd -P) || error "BACKUP_DIR no existe o no se puede abrir"
[[ $CARPETA =~ ^/+$ ]] && error "BACKUP_DIR no puede ser la raíz del disco"
leer_clave
comprobar_version pg_dump "$BACKUP_DB"

TRABAJO=$(mktemp -d "$CARPETA/.en-curso.XXXXXX") || error "No se puede escribir en BACKUP_DIR"
trap 'rm -f -- "$TRABAJO/cifrado" "$TRABAJO/copia"; rmdir -- "$TRABAJO"' EXIT
trap 'exit 1' HUP INT TERM

ahora=$(date -u +%s)
# BSD (macOS) usa -r; GNU y BusyBox, -d @
fecha() { date -u -r "$1" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -d "@$1" +%Y%m%dT%H%M%SZ; }
sello=$(fecha "$ahora")
limite=$(fecha $((ahora - DIAS * 86400)))
readonly FECHA='[0-9]{8}T[0-9]{6}Z'
[[ $sello =~ ^$FECHA$ && $limite =~ ^$FECHA$ && $limite < $sello ]] || error "No se puede calcular la fecha"

pg pg_dump -w -Fc -d "$BACKUP_DB" | aes -salt >"$TRABAJO/cifrado" ||
  error "La copia ha fallado. No se borra ninguna anterior"
codigo=$(firma <"$TRABAJO/cifrado") || error "No se puede firmar la copia. No se borra ninguna anterior"
{ printf '%s %s\n' "$MARCA" "$codigo" && cat "$TRABAJO/cifrado"; } >"$TRABAJO/copia" ||
  error "No se puede escribir la copia. No se borra ninguna anterior"

# Se abre y se lee entera antes de darla por buena
comprobar_firma "$TRABAJO/copia"
leer_copia "$TRABAJO/copia" pg pg_restore -f - >/dev/null ||
  error "La copia nueva no se puede leer. No se borra ninguna anterior"

destino=$CARPETA/${BACKUP_DB}_$sello.dump.enc
[ ! -e "$destino" ] || error "Ya existe $destino"
mv -- "$TRABAJO/copia" "$destino"
echo "Copia creada: $destino ($(wc -c <"$destino" | tr -d ' ') bytes)"

# La antigüedad sale del nombre: la fecha del archivo cambia al moverlo o copiarlo.
for archivo in "$CARPETA/${BACKUP_DB}_"*.dump.enc; do
  [ -f "$archivo" ] && [ ! -L "$archivo" ] || continue
  [[ ${archivo##*/} =~ ^${BACKUP_DB}_($FECHA)\.dump\.enc$ ]] || continue
  [[ ${BASH_REMATCH[1]} < $limite ]] || continue
  rm -f -- "$archivo"
  echo "Borrada por tener más de $DIAS días: ${archivo##*/}"
done

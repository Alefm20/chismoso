#!/usr/bin/env bash
# Restaura una copia de backup.sh en una base que ya exista y esté vacía, y compara
# las filas de cada tabla con las de la copia. No crea, vacía ni borra bases.
#
# Uso: restore.sh <copia.dump.enc> <base-destino>
#
# Usa BACKUP_KEY_FILE o BACKUP_KEY, PG_BIN y las variables de PostgreSQL, como
# backup.sh. Los roles que nombra la copia deben existir en el servidor. Todo va en
# una transacción: si falla a mitad, la base se queda vacía.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

[ $# -eq 2 ] || error "Uso: restore.sh <copia.dump.enc> <base-destino>"
COPIA=$1
BASE=$2
validar_base "$BASE"
[ -f "$COPIA" ] || error "No existe la copia: $COPIA"
leer_clave
comprobar_version pg_restore "$BASE"

objetos=$(consulta "$BASE" <<'SQL'
with propio as (
  select oid, nspname from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema'
)
select (select count(*) from propio where nspname <> 'public')
     + (select count(*) from pg_class where relnamespace in (select oid from propio))
     + (select count(*) from pg_proc where pronamespace in (select oid from propio))
     + (select count(*) from pg_type where typnamespace in (select oid from propio))
     + (select count(*) from pg_largeobject_metadata);
SQL
) || error "No se puede comprobar si «$BASE» está vacía"
[ "$objetos" = 0 ] || error "La base «$BASE» no está vacía. No se ha escrito nada"

comprobar_firma "$COPIA"

# Filas de cada tabla según la copia: las líneas entre «COPY … FROM stdin;» y «\.»
esperadas=$(leer_copia "$COPIA" pg pg_restore --data-only -f - | awk '
  dentro && $0 == "\\." { print tabla "\t" filas; dentro = 0; next }
  dentro { filas++; next }
  /^COPY .* FROM stdin;$/ { tabla = $0; sub(/^COPY /, "", tabla); sub(/ +(\(.*\) )?FROM stdin;$/, "", tabla); filas = 0; dentro = 1 }
' | sort) || error "No se puede leer la copia"

leer_copia "$COPIA" pg pg_restore -w --single-transaction -d "$BASE" ||
  error "La restauración ha fallado. La base se queda como estaba"

# ONLY y relkind «r»: en las tablas particionadas las filas están en cada partición
restauradas=$(consulta "$BASE" <<'SQL' | sort
select format('select %L, count(*) from only %s', t, t)
from (
  select format('%I.%I', n.nspname, c.relname) as t
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
) tablas \gexec
SQL
) || error "No se pueden contar las filas de «$BASE»"

printf '%-50s %12s %12s\n' TABLA COPIA RESTAURADAS
join -t $'\t' -a 1 -a 2 -e falta -o 0,1.2,2.2 <(echo "$esperadas") <(echo "$restauradas") |
  while IFS=$'\t' read -r tabla copia base; do printf '%-50s %12s %12s\n' "$tabla" "$copia" "$base"; done

[ "$esperadas" = "$restauradas" ] || error "Las filas no coinciden. Revisa «$BASE» antes de usarla"
echo "Restauración correcta en «$BASE»: coinciden las filas de todas las tablas"

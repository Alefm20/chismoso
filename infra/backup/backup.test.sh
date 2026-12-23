#!/usr/bin/env bash
# Prueba real de backup.sh y restore.sh contra un PostgreSQL, con datos inventados.
# Crea y borra solo sus dos bases, <prefijo>_origen y <prefijo>_destino; si ya
# existen, se detiene sin tocarlas.
#
# Uso: PG_BIN=<carpeta de pg_dump> [BACKUP_TEST_DB_PREFIX=chismoso_test_backup] ./backup.test.sh
set -uo pipefail

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PREFIJO=${BACKUP_TEST_DB_PREFIX:-chismoso_test_backup}
[[ $PREFIJO =~ ^chismoso_test_[a-z0-9_]+$ ]] || { echo "El prefijo debe empezar por chismoso_test_" >&2; exit 2; }
PG_BIN=${PG_BIN:-$(dirname "$(command -v pg_dump)")}
ORIGEN=${PREFIJO}_origen
DESTINO=${PREFIJO}_destino
CLAVE=clave-inventada-solo-para-esta-prueba-0123456789
OTRA=otra-clave-inventada-para-esta-prueba-987654321

TMP=$(mktemp -d "${TMPDIR:-/tmp}/chismoso-backup-test.XXXXXX")
CREADAS=()
limpiar() {
  local b
  for b in ${CREADAS[@]+"${CREADAS[@]}"}; do "$PG_BIN/dropdb" "$b"; done
  rm -rf "$TMP"
}
trap limpiar EXIT

fallos=0
ok() { echo "ok    $1"; }
mal() { echo "FALLO $1"; fallos=$((fallos + 1)); sed 's/^/      | /' "$TMP/salida"; }
# comprobar <descripción> <orden...>: la orden debe terminar bien
comprobar() { local d=$1; shift; if "$@"; then ok "$d"; else mal "$d"; fi; }
sql() { "$PG_BIN/psql" -X -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
nueva_base() { "$PG_BIN/createdb" "$1" || exit 2; CREADAS+=("$1"); }
vaciar_destino() { "$PG_BIN/dropdb" "$DESTINO" && "$PG_BIN/createdb" "$DESTINO"; }
esta_vacia() { [ "$(sql "$DESTINO" "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'")" = 0 ]; }

# falla_con <texto> <orden...>: termina mal y lo explica
falla_con() { local t=$1; shift; "$@" >"$TMP/salida" 2>&1 && return 1; grep -qF -- "$t" "$TMP/salida"; }
copia() { env BACKUP_DB="$ORIGEN" BACKUP_DIR="$DIR" BACKUP_KEY_FILE="$TMP/clave" PG_BIN="$PG_BIN" "$@" bash "$AQUI/backup.sh"; }
restaura() { env BACKUP_KEY_FILE="${ARCHIVO_CLAVE:-$TMP/clave}" PG_BIN="$PG_BIN" bash "$AQUI/restore.sh" "$@"; }

: >"$TMP/salida"
DIR=$TMP/copias
mkdir "$DIR"
(umask 077; echo "$CLAVE" >"$TMP/clave"; echo "$OTRA" >"$TMP/otra"; echo corta >"$TMP/corta")

nueva_base "$ORIGEN"
nueva_base "$DESTINO"
"$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -d "$ORIGEN" >/dev/null <<'SQL' || exit 2
create type estado as enum ('nueva', 'vista');
create table oferta (id bigint generated always as identity primary key, titulo text not null, precio numeric(12,2), estado estado default 'nueva', extra jsonb);
insert into oferta (titulo, precio, extra)
  select 'Batería ñ ' || i || E'\tcon tabulador\ny salto', i * 1.05, jsonb_build_object('n', i) from generate_series(1, 5000) i;
insert into oferta (titulo) values (E'\\.'), ('COPY public.oferta (id) FROM stdin;');
create table "Tabla Rara" ("Mi Columna" text);
insert into "Tabla Rara" values (null), (''), ('x');
create table "Rara (a) y ""b"". c" ("x (y)" text);
insert into "Rara (a) y ""b"". c" values ('uno'), ('dos');
create table vacia (id int);
create schema otro;
create table otro.nota (id int primary key, cuerpo bytea);
insert into otro.nota values (1, '\x00ff0a5c');
create table historial (dia date, valor int) partition by range (dia);
create table historial_2026 partition of historial for values from ('2026-01-01') to ('2027-01-01');
insert into historial select date '2026-01-01' + i, i from generate_series(0, 99) i;
alter table oferta enable row level security;
alter table oferta force row level security;
create policy nadie on oferta using (false);
create function no_cambiar() returns trigger language plpgsql as $$ begin raise exception 'solo añadir'; end $$;
create trigger solo_anadir before insert or update or delete on otro.nota for each row execute function no_cambiar();
SQL

huella() {
  local t
  for t in oferta '"Tabla Rara"' '"Rara (a) y ""b"". c"' vacia otro.nota historial; do
    sql "$1" "select '$t', count(*), md5(string_agg(t::text, '|' order by t::text)) from $t t" || return 1
  done
  sql "$1" "select last_value from oferta_id_seq; select polname from pg_policy; select tgname from pg_trigger where not tgisinternal"
}

echo '# Copia y restauración'
comprobar 'la copia termina bien' eval 'copia >"$TMP/salida" 2>&1'
ARCHIVO=$(ls "$DIR"/"$ORIGEN"_*.dump.enc 2>/dev/null | head -1)
[ -n "$ARCHIVO" ] || { echo 'Sin copia no se puede seguir'; exit 1; }
comprobar 'el nombre lleva base y fecha' eval '[[ ${ARCHIVO##*/} =~ ^${ORIGEN}_[0-9]{8}T[0-9]{6}Z\.dump\.enc$ ]]'
comprobar 'solo la persona dueña puede leerla' eval '[ "$(ls -l "$ARCHIVO" | cut -c1-10)" = "-rw-------" ]'
comprobar 'no quedan archivos a medias' eval '[ "$(ls -A "$DIR" | wc -l)" -eq 1 ]'
comprobar 'el contenido va cifrado' eval '! LC_ALL=C grep -qaE "PGDMP|oferta|Tabla Rara" "$ARCHIVO"'
comprobar 'la restauración termina bien' eval 'restaura "$ARCHIVO" "$DESTINO" >"$TMP/salida" 2>&1'
cp "$TMP/salida" "$TMP/restauracion"
comprobar 'muestra las filas de cada tabla' eval 'grep -qE "public.oferta +5002 +5002" "$TMP/salida" && grep -qE "public.vacia +0 +0" "$TMP/salida" && grep -qE "public.historial_2026 +100 +100" "$TMP/salida"'
comprobar 'cuenta bien una tabla con paréntesis, comillas y punto en el nombre' eval 'grep -qE "public.\"Rara \(a\) y \"\"b\"\"\. c\" +2 +2" "$TMP/salida"'
comprobar 'origen y destino tienen los mismos datos' eval '[ "$(huella "$ORIGEN")" = "$(huella "$DESTINO")" ] && [ -n "$(huella "$DESTINO")" ]'

echo '# Negativas al restaurar'
antes=$(huella "$DESTINO")
comprobar 'se niega si la base no está vacía' falla_con 'no está vacía' restaura "$ARCHIVO" "$DESTINO"
comprobar 'y no la cambia' eval '[ "$(huella "$DESTINO")" = "$antes" ]'
comprobar 'exige el nombre de la base' falla_con 'Uso:' restaura "$ARCHIVO"
comprobar 'no admite una cadena de conexión como nombre' falla_con 'Nombre de base no válido' restaura "$ARCHIVO" 'postgresql:///postgres'
comprobar 'no crea una base que no existe' falla_con 'does not exist' env LC_ALL=C LC_MESSAGES=C bash -c 'BACKUP_KEY_FILE=$1 PG_BIN=$2 bash "$3" "$4" "$5"' _ "$TMP/clave" "$PG_BIN" "$AQUI/restore.sh" "$ARCHIVO" "${PREFIJO}_no_existe"

vaciar_destino
sql "$DESTINO" 'create function ocupada() returns int language sql as $$ select 1 $$' >/dev/null
comprobar 'una base con solo una función tampoco está vacía' falla_con 'no está vacía' restaura "$ARCHIVO" "$DESTINO"
vaciar_destino

tam=$(wc -c <"$ARCHIVO")
for pos in 20 100 $((tam / 2)) $((tam - 1)); do
  cp "$ARCHIVO" "$TMP/alterada"
  byte=$(dd if="$TMP/alterada" bs=1 skip="$pos" count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
  printf "\\x$(printf %x $((byte ^ 1)))" | dd of="$TMP/alterada" bs=1 seek="$pos" conv=notrunc 2>/dev/null
  comprobar "un bit cambiado en el byte $pos hace fallar la restauración" falla_con 'alterada o la clave' restaura "$TMP/alterada" "$DESTINO"
done
head -c $((tam - 16)) "$ARCHIVO" >"$TMP/cortada"
comprobar 'una copia cortada hace fallar la restauración' falla_con 'alterada o la clave' restaura "$TMP/cortada" "$DESTINO"
ARCHIVO_CLAVE=$TMP/otra
comprobar 'otra clave hace fallar la restauración' falla_con 'alterada o la clave' restaura "$ARCHIVO" "$DESTINO"
unset ARCHIVO_CLAVE
RENOMBRADA=$TMP/${ORIGEN}_20300101T000000Z.dump.enc
cp "$ARCHIVO" "$RENOMBRADA"
comprobar 'una copia con otra fecha en el nombre no se restaura' falla_con "Su nombre es ${ARCHIVO##*/}" restaura "$RENOMBRADA" "$DESTINO"
mkdir "$TMP/sin-tablas"
# backup.sh no deja crear una copia sin tablas: se fabrica con las piezas de lib.sh
bash -c '. "$1/lib.sh"; BACKUP_KEY_FILE=$2 leer_clave; "$3/pg_dump" -Fc -d "$4" | aes -salt >"$5/cifrado"; empaquetar "$6" "$5/cifrado" >"$5/$6.dump.enc"' _ \
  "$AQUI" "$TMP/clave" "$PG_BIN" "$DESTINO" "$TMP/sin-tablas" "${DESTINO}_20260101T000000Z"
comprobar 'una copia sin tablas no se da por restaurada' falla_con 'no contiene ninguna tabla' restaura "$TMP/sin-tablas/${DESTINO}_20260101T000000Z.dump.enc" "$DESTINO"
comprobar 'tras los fallos la base sigue vacía' esta_vacia

echo '# La clave no se ve'
# Envoltorios que apuntan los argumentos con los que se llama a cada programa
mkdir "$TMP/espia"
for p in "$PG_BIN/pg_dump" "$PG_BIN/pg_restore" "$PG_BIN/psql" "$(command -v openssl)"; do
  printf '#!/bin/bash\nprintf "%%s\\n" "$0 $*" >>"%s"\n[ -z "${BACKUP_KEY+x}" ] || echo ENTORNO-CON-CLAVE >>"%s"\nexec "%s" "$@"\n' "$TMP/argumentos" "$TMP/argumentos" "$p" >"$TMP/espia/${p##*/}"
done
chmod +x "$TMP"/espia/*
mkdir "$TMP/copias-espia"
comprobar 'la clave también se admite por variable' eval 'env -u BACKUP_KEY_FILE BACKUP_KEY="$CLAVE" BACKUP_DB="$ORIGEN" BACKUP_DIR="$TMP/copias-espia" PG_BIN="$TMP/espia" PATH="$TMP/espia:$PATH" bash -x "$AQUI/backup.sh" >"$TMP/salida" 2>&1'
cp "$TMP/salida" "$TMP/registro"
comprobar 'y restaura igual' eval 'env BACKUP_KEY="$CLAVE" PG_BIN="$TMP/espia" PATH="$TMP/espia:$PATH" bash -x "$AQUI/restore.sh" "$TMP"/copias-espia/*.enc "$DESTINO" >"$TMP/salida" 2>&1'
cat "$TMP/salida" >>"$TMP/registro"
comprobar 'el espía vio los cuatro programas' eval '(for p in openssl pg_dump pg_restore psql; do grep -q "/$p " "$TMP/argumentos" || exit 1; done)'
comprobar 'no está en los argumentos ni en el entorno de los programas' eval '! grep -qE "$CLAVE|ENTORNO-CON-CLAVE" "$TMP/argumentos"'
comprobar 'no está en la salida, ni con bash -x' eval '! grep -q "$CLAVE" "$TMP/registro"'

echo '# Conservación: 14 días y siempre las 14 más recientes'
hace() { date -u -v"-$1d" "+${2:-$ORIGEN}_%Y%m%dT%H%M%SZ.dump.enc" 2>/dev/null || date -u -d "$1 days ago" "+${2:-$ORIGEN}_%Y%m%dT%H%M%SZ.dump.enc"; }
cuantas() { ls "$DIR"/*.dump.enc | wc -l | tr -d ' '; }

DIR=$TMP/pocas
mkdir "$DIR"
for d in 20 21 22; do touch "$DIR/$(hace $d)" "$DIR/$(hace $d "$DESTINO")"; done
antes=$(ls -AR "$DIR")
vaciar_destino
comprobar 'una copia sin tablas falla' falla_con 'no contiene ninguna tabla' copia BACKUP_DB="$DESTINO"
comprobar 'y no aparece ni desaparece ningún archivo' eval '[ "$(ls -AR "$DIR")" = "$antes" ]'
comprobar 'con pocas copias, una correcta' eval 'copia >"$TMP/salida" 2>&1'
comprobar 'no borra ninguna, aunque tengan más de 14 días' eval '[ "$(cuantas)" = 7 ]'

# date que va un año adelantado al dar la hora
mkdir "$TMP/reloj"
printf '#!/bin/bash\n[ "$*" = "-u +%%s" ] && echo $(($(%s -u +%%s) + 31536000)) || exec %s "$@"\n' "$(command -v date)" "$(command -v date)" >"$TMP/reloj/date"
chmod +x "$TMP/reloj/date"
DIR=$TMP/adelantado
mkdir "$DIR"
for d in 1 2 3; do touch "$DIR/$(hace $d)"; done
comprobar 'con el reloj un año adelantado, una copia' eval 'copia PATH="$TMP/reloj:$PATH" >"$TMP/salida" 2>&1'
comprobar 'no borra las de los últimos días' eval '[ "$(cuantas)" = 4 ]'

DIR=$TMP/conservar
mkdir "$DIR" "$DIR/sub"
VIEJA=$(hace 15); RECIENTE=$(hace 13)
for d in 1 2 3 4 5 6 7 8 9 10 11 12 16; do touch "$DIR/$(hace $d)"; done
AJENOS=("otra_$VIEJA" "$VIEJA.bak" "x$VIEJA" "${ORIGEN}_x_20200101T000000Z.dump.enc" "${ORIGEN}_20200101.dump.enc" notas.txt "sub/$VIEJA")
touch "$DIR/$VIEJA" "$DIR/$RECIENTE"
for a in "${AJENOS[@]}"; do touch -t 202001010000 "$DIR/$a"; done
touch -t 202001010000 "$DIR/$RECIENTE"
ln -s "$TMP/clave" "$DIR/${ORIGEN}_20200102T000000Z.dump.enc"

# Restos de copias cortadas con kill -9, y lo que no se debe tocar
for d in abcdef vigent ajenaa; do mkdir "$DIR/.en-curso.$d"; touch "$DIR/.en-curso.$d/cifrado"; done
touch "$DIR/.en-curso.ajenaa/notas"
mkdir "$DIR/.en-curso.otra-cosa"
touch -t 202001010000 "$DIR/.en-curso.abcdef" "$DIR/.en-curso.ajenaa" "$DIR/.en-curso.otra-cosa"

# pg_dump que escribe algo y falla
mkdir "$TMP/roto"
for p in pg_restore psql; do ln -s "$TMP/espia/$p" "$TMP/roto/$p"; done
printf '#!/bin/bash\n[ "$1" = --version ] && exec "%s" --version\necho a-medias\nexit 1\n' "$PG_BIN/pg_dump" >"$TMP/roto/pg_dump"
chmod +x "$TMP/roto/pg_dump"
antes=$(ls "$DIR")
comprobar 'si pg_dump falla, la copia falla' falla_con 'No se borra ninguna' copia PG_BIN="$TMP/roto"
comprobar 'y no aparece ni desaparece ninguna copia' eval '[ "$(ls "$DIR")" = "$antes" ]'
comprobar 'limpia la carpeta de una copia cortada hace tiempo' eval '[ ! -e "$DIR/.en-curso.abcdef" ]'
comprobar 'no toca una copia en marcha ni carpetas ajenas' eval '[ -e "$DIR/.en-curso.vigent/cifrado" ] && [ -e "$DIR/.en-curso.ajenaa/notas" ] && [ -e "$DIR/.en-curso.otra-cosa" ]'

# sync que falla: aún no se puede borrar nada
mkdir "$TMP/disco"
printf '#!/bin/bash\nexit 1\n' >"$TMP/disco/sync"
chmod +x "$TMP/disco/sync"
comprobar 'si la copia nueva no llega al disco, falla' falla_con 'No se borra ninguna' copia PATH="$TMP/disco:$PATH"
comprobar 'y no borra las antiguas' eval '[ -e "$DIR/$VIEJA" ]'
rm "$DIR/$(ls -t "$DIR" | head -1)"
sleep 1

comprobar 'una copia correcta, la número 14 de las recientes' eval 'copia >"$TMP/salida" 2>&1'
comprobar 'borra las de 15 y 16 días' eval '[ "$(grep -c "^Borrada" "$TMP/salida")" = 2 ] && [ ! -e "$DIR/$VIEJA" ]'
comprobar 'conserva la de 13 días' eval '[ -e "$DIR/$RECIENTE" ]'
comprobar 'conserva todo lo que no sigue el patrón exacto' eval '(for a in "${AJENOS[@]}"; do [ -e "$DIR/$a" ] || exit 1; done)'
comprobar 'no toca enlaces simbólicos' eval '[ -L "$DIR/${ORIGEN}_20200102T000000Z.dump.enc" ] && [ -e "$TMP/clave" ]'

echo '# Configuración incorrecta'
comprobar 'sin carpeta no hace nada' falla_con 'BACKUP_DIR' copia BACKUP_DIR=
comprobar 'no admite la raíz como carpeta' falla_con 'BACKUP_DIR' copia BACKUP_DIR=/
comprobar 'no admite una carpeta relativa' falla_con 'BACKUP_DIR' copia BACKUP_DIR=copias
comprobar 'no admite una carpeta que no existe' falla_con 'BACKUP_DIR' copia BACKUP_DIR="$TMP/no-existe"
comprobar 'sin base no hace nada' falla_con 'Nombre de base no válido' copia BACKUP_DB=
comprobar 'sin clave no hace nada' falla_con 'BACKUP_KEY' copia BACKUP_KEY_FILE=
comprobar 'no admite una clave corta' falla_con '32 caracteres' copia BACKUP_KEY_FILE="$TMP/corta"
for permiso in 640 604; do
  cp "$TMP/clave" "$TMP/abierta"
  chmod "$permiso" "$TMP/abierta"
  comprobar "no admite un archivo de clave con permisos $permiso" falla_con 'chmod 600' copia BACKUP_KEY_FILE="$TMP/abierta"
done
mkdir "$TMP/version"
for p in pg_restore psql; do ln -s "$TMP/espia/$p" "$TMP/version/$p"; done
printf '#!/bin/bash\necho "pg_dump (PostgreSQL) 9.6"\n' >"$TMP/version/pg_dump"
chmod +x "$TMP/version/pg_dump"
comprobar 'exige el pg_dump de la versión del servidor' falla_con 'misma versión' copia PG_BIN="$TMP/version"

echo
echo '# Recuento mostrado por restore.sh'
cat "$TMP/restauracion"
echo
[ "$fallos" -eq 0 ] && echo 'Todo en verde' || echo "$fallos comprobaciones fallidas"
[ "$fallos" -eq 0 ]

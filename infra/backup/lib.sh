# Funciones comunes de backup.sh y restore.sh. No se ejecuta directamente.
#
# Formato de una copia: una línea «CHISMOSO2 <base>_<fecha> <HMAC-SHA256 en
# hexadecimal>» y, a continuación, el volcado de pg_dump (-Fc) cifrado con
# AES-256-CBC y PBKDF2. `openssl enc` no detecta alteraciones por sí solo; por eso
# se firman la base, la fecha y el volcado cifrado, y la firma se comprueba antes
# de descifrar nada.

{ set +x; } 2>/dev/null # con `bash -x` la clave acabaría en el registro
umask 077
export LC_ALL=C

readonly MARCA=CHISMOSO2
readonly FECHA='[0-9]{8}T[0-9]{6}Z'

error() {
  echo "ERROR: $*" >&2
  exit 1
}

# La clave sale de BACKUP_KEY_FILE y no se pasa a ningún programa por argumentos ni
# por entorno, solo por un descriptor. BACKUP_KEY, con el valor, también se admite,
# pero queda a la vista en el entorno del proceso y en `docker inspect`.
leer_clave() {
  local permisos
  if [ -n "${BACKUP_KEY_FILE:-}" ]; then
    if [ -f "$BACKUP_KEY_FILE" ]; then
      permisos=$(ls -ldL -- "$BACKUP_KEY_FILE") || error "No se puede leer BACKUP_KEY_FILE"
      [ "${permisos:4:6}" = ------ ] || error "Otros usuarios pueden leer el archivo de la clave: chmod 600"
    fi
    CLAVE=$(cat -- "$BACKUP_KEY_FILE") || error "No se puede leer BACKUP_KEY_FILE"
  elif [ -n "${BACKUP_KEY:-}" ]; then
    CLAVE=$BACKUP_KEY
  else
    error "Falta la clave: define BACKUP_KEY_FILE"
  fi
  export -n CLAVE
  unset BACKUP_KEY
  [[ $CLAVE != *$'\n'* ]] || error "La clave debe ocupar una sola línea"
  [ "${#CLAVE}" -ge 32 ] || error "La clave debe tener al menos 32 caracteres (openssl rand -base64 48)"
}

# Un nombre simple: libpq trataría «a=b» o una URL como cadena de conexión.
validar_base() {
  [[ $1 =~ ^[A-Za-z0-9_][A-Za-z0-9_-]*$ ]] || error "Nombre de base no válido: «$1»"
}

pg() {
  local programa=$1
  shift
  "${PG_BIN:+$PG_BIN/}$programa" "$@"
}

# row_security=off: si el usuario no puede ver todas las filas, da error en vez
# de contar de menos.
consulta() {
  PGOPTIONS="${PGOPTIONS:-} -c row_security=off" pg psql -X -w -At -F $'\t' -v ON_ERROR_STOP=1 -d "$1"
}

# comprobar_version <programa> <base>
comprobar_version() {
  local servidor cliente
  servidor=$(consulta "$2" <<<"select current_setting('server_version_num')::int / 10000") || error "No se puede consultar la base «$2»"
  cliente=$(pg "$1" --version) || error "No se puede ejecutar $1"
  [[ $cliente =~ \(PostgreSQL\)\ ([0-9]+) ]] || error "Versión de $1 desconocida: $cliente"
  [ "${BASH_REMATCH[1]}" = "$servidor" ] ||
    error "$1 es de PostgreSQL ${BASH_REMATCH[1]} y el servidor es $servidor: indica en PG_BIN la carpeta de la misma versión"
}

hexadecimal() { od -An -v -tx1 | tr -d ' \n'; }

aes() { openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -pass fd:3 "$@" 3< <(printf '%s\n' "$CLAVE"); }

descifrar() { tail -n +2 "$1" | aes -d; }

# firma <entrada estándar>: HMAC-SHA256 (RFC 2104). Se compone a mano porque
# `openssl dgst -hmac` pide la clave como argumento. La clave de firma es distinta
# de la de cifrado y sale de la misma con PBKDF2: 32 bytes de AES-CTR sobre ceros.
firma() {
  local clave i byte interior='' exterior=''
  clave=$(head -c 32 /dev/zero | openssl enc -aes-256-ctr -nosalt -pbkdf2 -iter 600000 -md sha256 -pass fd:3 3< <(printf '%s\n' "$CLAVE") | hexadecimal) || return 1
  [ "${#clave}" -eq 64 ] || return 1
  for ((i = 0; i < 64; i++)); do
    byte=0
    [ "$i" -ge 32 ] || byte=$((16#${clave:i*2:2}))
    interior+=$(printf '\\x%02x' $((byte ^ 0x36)))
    exterior+=$(printf '\\x%02x' $((byte ^ 0x5c)))
  done
  { printf "$interior" && cat; } | openssl dgst -sha256 -binary |
    { printf "$exterior" && cat; } | openssl dgst -sha256 -binary | hexadecimal
}

# empaquetar <base>_<fecha> <volcado cifrado>: escribe la copia en la salida
empaquetar() {
  local codigo
  codigo=$({ printf '%s %s\n' "$MARCA" "$1" && cat -- "$2"; } | firma) || return 1
  printf '%s %s %s\n' "$MARCA" "$1" "$codigo" && cat -- "$2"
}

# comprobar_firma <copia> <nombre>: termina con error si la copia no es exactamente
# la que se firmó con esta clave y ese nombre.
comprobar_firma() {
  local cabecera nombre codigo esperado
  IFS= read -r cabecera <"$1" || error "La copia está alterada o la clave no es la suya"
  [[ $cabecera =~ ^$MARCA\ ([A-Za-z0-9_-]+_$FECHA)\ ([0-9a-f]{64})$ ]] || error "La copia está alterada o la clave no es la suya"
  nombre=${BASH_REMATCH[1]}
  codigo=${BASH_REMATCH[2]}
  esperado=$({ printf '%s %s\n' "$MARCA" "$nombre" && tail -n +2 "$1"; } | firma) || error "No se puede calcular la firma de la copia"
  [ "$codigo" = "$esperado" ] || error "La copia está alterada o la clave no es la suya"
  [ "$2" = "$nombre.dump.enc" ] || error "La copia ha cambiado de nombre. Su nombre es $nombre.dump.enc: comprueba que es la que quieres y devuélveselo"
}

# leer_copia <copia> <orden...>: pasa el volcado descifrado a la orden sin
# escribirlo en disco. Lo que la orden no lea se descarta para no cortar a openssl.
leer_copia() {
  local copia=$1
  shift
  descifrar "$copia" | {
    estado=0
    "$@" || estado=$?
    cat >/dev/null
    exit "$estado"
  }
}

# filas_de_copia <copia>: «tabla<TAB>filas» de cada tabla. Lee la copia entera y
# cuenta las líneas entre «COPY … FROM stdin;» y «\.».
filas_de_copia() {
  leer_copia "$1" pg pg_restore --data-only -f - | awk '
    dentro && $0 == "\\." { print tabla "\t" filas; dentro = 0; next }
    dentro { filas++; next }
    /^COPY .* FROM stdin;$/ {
      # esquema.tabla, cada uno con comillas o sin ellas
      match($0, /^COPY ("([^"]|"")*"|[^". ]+)\.("([^"]|"")*"|[^". ]+)/)
      tabla = substr($0, 6, RLENGTH - 5); filas = 0; dentro = 1
    }
  ' | sort
}

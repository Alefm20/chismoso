// Deja chismoso_api listo para que el worker arranque con él. Repetible.
// Uso: npm run db:ensure-role, después de las migraciones, con el dueño de las
// tablas en DATABASE_URL_MIGRATE o, si falta, en DATABASE_URL.
//   1. Si está DB_API_PASSWORD, la pone como contraseña del rol (no puede ir en
//      una migración; solo ASCII visible). A Postgres le llega el verificador
//      SCRAM, no la contraseña. Sin ella, no toca la contraseña.
//   2. Repite el permiso CONNECT, que no viaja en las copias.
//   3. pg-boss: el esquema y todo su contenido pasan a chismoso_api y, si faltan
//      sus tablas, las instala. chismoso_api no puede crear esquemas, y pg-boss lo
//      intenta siempre que no se encuentra instalado.
// No cambia con qué rol se conecta la aplicación.
import 'dotenv/config';
import pg from 'pg';
import { getConstructionPlans } from 'pg-boss';
import { setRolePassword } from './api-role-password.ts';

const ROLE = 'chismoso_api';

const OWN_PGBOSS = `DO $do$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'pgboss') THEN
    EXECUTE 'ALTER SCHEMA pgboss OWNER TO chismoso_api';
    FOR r IN
      SELECT c.relname, c.relkind FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'pgboss' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
         -- Las secuencias ligadas a una tabla cambian con ella.
         AND NOT (c.relkind = 'S' AND EXISTS (
           SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')))
    LOOP
      EXECUTE format('ALTER %s pgboss.%I OWNER TO chismoso_api',
        CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
        r.relname);
    END LOOP;
    FOR r IN
      SELECT p.oid::regprocedure AS sig, p.prokind FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'pgboss'
    LOOP
      EXECUTE format('ALTER %s %s OWNER TO chismoso_api',
        CASE r.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, r.sig);
    END LOOP;
    FOR r IN
      SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = 'pgboss' AND t.typtype IN ('e', 'd')
    LOOP
      EXECUTE format('ALTER TYPE pgboss.%I OWNER TO chismoso_api', r.typname);
    END LOOP;
  END IF;
END
$do$;
`;

const connectionString = process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL;
if (!connectionString) throw new Error('Falta DATABASE_URL_MIGRATE o DATABASE_URL (dueño de las tablas)');

const db = new pg.Client({ connectionString });
await db.connect();
try {
  const { rowCount } = await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE]);
  if (!rowCount) throw new Error(`No existe el rol ${ROLE}: aplica antes las migraciones`);

  const password = process.env.DB_API_PASSWORD;
  if (password) await setRolePassword(db, ROLE, password);
  const { rows: [{ name }] } = await db.query('SELECT current_database() AS name');
  await db.query(`GRANT CONNECT ON DATABASE ${db.escapeIdentifier(name)} TO ${ROLE}`);

  await db.query(`CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION ${ROLE}`);
  await db.query(OWN_PGBOSS);
  const { rows: [{ installed }] } = await db.query("SELECT to_regclass('pgboss.version') IS NOT NULL AS installed");
  if (!installed) {
    // Como chismoso_api, para que todo nazca siendo suyo.
    await db.query(`SET ROLE ${ROLE}`);
    await db.query(getConstructionPlans('pgboss', { createSchema: false }));
    await db.query('RESET ROLE');
  }
  console.log(`${ROLE}: contraseña ${password ? 'puesta' : 'sin tocar'}, pg-boss ${installed ? 'ya instalado' : 'instalado'}`);
} finally {
  await db.end();
}

// Pruebas que hace infra/probar.sh dentro del contenedor de la API o del worker, con su
// propio Node y sus librerías (llega por la entrada estándar). Uso: node - <prueba> <correo>,
// con la contraseña en PROBAR_CLAVE.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { encode } from '@auth/core/jwt';
import ExcelJS from 'exceljs';
import pg from 'pg';

const [prueba, email] = process.argv.slice(2);
const API = 'http://127.0.0.1:4000';
const clave = { 'x-client-key': process.env.WEB_CLIENT_KEY };
const comprobar = (bien, texto) => {
  console.log(`${bien ? 'bien ' : 'FALLO'}  ${texto}`);
  if (!bien) process.exitCode = 1;
};

/** Entra y firma la misma cookie que firma la web. */
async function sesion() {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { ...clave, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: process.env.PROBAR_CLAVE }),
  });
  if (!res.ok) throw new Error(`POST /auth/login respondió ${res.status}`);
  const { user } = await res.json();
  const nombre = '__Secure-authjs.session-token';
  const token = await encode({ token: { userId: user.id, v: 1, sv: user.sessionVersion }, secret: process.env.AUTH_SECRET, salt: nombre, maxAge: 600 });
  return { ...clave, cookie: `${nombre}=${token}` };
}

const cgroup = (archivo) => readFileSync(`/sys/fs/cgroup/${archivo}`, 'utf8').trim();
const mb = (bytes) => Math.round(Number(bytes) / 1024 / 1024);
const muertes = () => Number(/^oom_kill (\d+)/m.exec(cgroup('memory.events'))?.[1] ?? 0);

/** Zip con las entradas dadas; `declarado` miente sobre el tamaño descomprimido. */
function zip(archivos, declarado) {
  const locales = [], directorio = [];
  let posicion = 0;
  for (const [ruta, texto] of Object.entries(archivos)) {
    const nombre = Buffer.from(ruta), datos = deflateRawSync(texto), bytes = declarado ?? Buffer.byteLength(texto);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(datos.length, 18);
    local.writeUInt32LE(bytes, 22); local.writeUInt16LE(nombre.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(datos.length, 20);
    central.writeUInt32LE(bytes, 24); central.writeUInt16LE(nombre.length, 28); central.writeUInt32LE(posicion, 42);
    locales.push(local, nombre, datos); directorio.push(central, nombre);
    posicion += 30 + nombre.length + datos.length;
  }
  const indice = Buffer.concat(directorio), fin = Buffer.alloc(22), n = Object.keys(archivos).length;
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(n, 8); fin.writeUInt16LE(n, 10);
  fin.writeUInt32LE(indice.length, 12); fin.writeUInt32LE(posicion, 16);
  return Buffer.concat([...locales, indice, fin]);
}

/** Libro de una celda con una tabla de textos que cabe en 40 KB y pide más de 400 MB. */
function libroHinchado() {
  const O = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const enlaces = (...partes) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${partes.map(([tipo, a], i) => `<Relationship Id="rId${i + 1}" Type="${O}/${tipo}" Target="${a}"/>`).join('')}</Relationships>`;
  return {
    '_rels/.rels': enlaces(['officeDocument', 'xl/workbook.xml']),
    'xl/workbook.xml': `<workbook xmlns="${M}" xmlns:r="${O}"><sheets><sheet name="Hoja" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': enlaces(['worksheet', 'worksheets/sheet1.xml'], ['sharedStrings', 'sharedStrings.xml']),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${M}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${M}">${'<si><r/></si>'.repeat(1_500_000)}</sst>`,
  };
}

const pruebas = {
  /** Con qué rol se conecta y si la separación por empresa actúa. */
  async base() {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const { rows: [rol] } = await db.query('SELECT rolname, rolsuper OR rolbypassrls AS puede_todo FROM pg_roles WHERE rolname = session_user');
    comprobar(rol.rolname === 'chismoso_api' && !rol.puede_todo, 'la API se conecta como chismoso_api, sin saltarse la separación por empresa');
    const cuenta = async (empresa) => {
      await db.query("SELECT set_config('app.tenant_id', $1, false)", [empresa]);
      return (await db.query('SELECT count(*)::int AS n FROM membership')).rows[0].n;
    };
    const { rows: [persona] } = await db.query('SELECT t.tenant_id FROM public.auth_user_by_email($1) u, public.auth_user_tenants(u.id) t', [email]);
    const [propia, ajena, ninguna] = [await cuenta(persona.tenant_id), await cuenta('00000000-0000-4000-8000-000000000000'), await cuenta('')];
    comprobar(propia > 0 && ajena === 0 && ninguna === 0, `personas visibles: ${propia} con su empresa, ${ajena} con otra, ${ninguna} sin ninguna`);
    const crear = await db.query('CREATE TABLE public.intrusa (a int)').then(() => 'creada', (e) => e.code);
    comprobar(crear === '42501', 'no puede crear tablas');
    await db.end();
  },

  /** Excel de 5.000 filas y Excel dañinos, con la API atendiendo a la vez. */
  async excel() {
    const cabeceras = await sesion();
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet('Listado');
    hoja.addRow(['Nombre', 'SKU', 'Stock']);
    for (let i = 1; i <= 5000; i++) hoja.addRow([`Producto inventado ${i}`, `PRUEBA-${i}`, i % 50]);
    const archivos = [
      ['5.000 filas', Buffer.from(await wb.xlsx.writeBuffer()), 201, null],
      ['millón y medio de textos vacíos: agota la memoria del lector', zip(libroHinchado()), 422, 'IMPORT_UNREADABLE'],
      ['dice ocupar 1 KB y son 30 MB', zip({ 'xl/workbook.xml': Buffer.alloc(30 * 1024 * 1024) }, 1024), 422, 'IMPORT_TOO_LARGE'],
      ['otra vez 5.000 filas', Buffer.from(await wb.xlsx.writeBuffer()), 201, null],
    ];
    const antes = muertes();
    for (const [nombre, contenido, estado, codigo] of archivos) {
      const form = new FormData();
      form.set('file', new Blob([contenido]), 'prueba.xlsx');
      let maximo = 0, peor = 0, seguir = true;
      const vigilar = (async () => {
        while (seguir) {
          const t = performance.now();
          const viva = await fetch(`${API}/health`, { headers: clave, signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
          peor = Math.max(peor, viva ? performance.now() - t : Infinity);
          maximo = Math.max(maximo, Number(cgroup('memory.current')));
          await new Promise((ok) => setTimeout(ok, 50));
        }
      })();
      const inicio = performance.now();
      const res = await fetch(`${API}/products/import/preview`, { method: 'POST', headers: cabeceras, body: form });
      const cuerpo = await res.json();
      seguir = false;
      await vigilar;
      const dado = cuerpo.code ?? cuerpo.error?.code ?? null;
      comprobar(
        res.status === estado && dado === codigo && peor < 5000,
        `Excel, ${nombre} (${Math.ceil(contenido.length / 1024)} KB): ${res.status} ${dado ?? ''} en ${((performance.now() - inicio) / 1000).toFixed(1)} s; contenedor hasta ${mb(maximo)} MB; /health tardó como mucho ${Math.round(peor)} ms`,
      );
    }
    comprobar(muertes() === antes, `el sistema no ha cerrado nada por falta de memoria (límite ${mb(cgroup('memory.max'))} MB)`);
  },

  /** Deja un archivo adjunto y devuelve su ruta. */
  async adjuntar() {
    const cabeceras = await sesion();
    const crear = await fetch(`${API}/assistant/sessions`, { method: 'POST', headers: { ...cabeceras, 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'all' }) });
    const conversacion = await crear.json();
    const form = new FormData();
    form.set('file', new Blob(['adjunto de prueba\n']), 'prueba.txt');
    const res = await fetch(`${API}/assistant/sessions/${conversacion.id}/attachments`, { method: 'POST', headers: cabeceras, body: form });
    const { id } = await res.json();
    if (!res.ok) throw new Error(`adjuntar: ${crear.status} ${res.status}`);
    const ruta = `/datos/attachments/${conversacion.id}/${id}.txt`;
    if (statSync(ruta).size !== 18) throw new Error('el adjunto no está entero');
    console.log(ruta);
  },

  /** Skills, plugin y lector de webs: lo que se busca al trabajar y no al arrancar. */
  async asistente() {
    const { resolveSkillPluginRoot } = await import('/app/api/dist/modules/assistant/chat-loader.js');
    const { ALL_SKILLS, hasSkills } = await import('/app/api/dist/modules/assistant/scopes/scope-skills.js');
    const raiz = resolveSkillPluginRoot(process.env.ASSISTANT_PLUGIN_DIR);
    comprobar(Boolean(raiz) && ALL_SKILLS.length > 0 && hasSkills(raiz, ALL_SKILLS), `skills del asistente en la imagen: ${ALL_SKILLS.length}`);

    const plugin = spawn(process.execPath, ['/app/claude/dist/main.js'], {
      env: { API_URL: API, PLUGIN_CLIENT_KEY: process.env.PLUGIN_CLIENT_KEY, CHISMOSO_AGENT_TOKEN: 'a.b.c' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const respuesta = new Promise((ok) => {
      plugin.stdout.once('data', (d) => ok(String(d)));
      plugin.once('close', () => ok(''));
      setTimeout(ok, 10_000, '').unref();
    });
    plugin.stdin.on('error', () => undefined);
    plugin.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } } })}\n`);
    comprobar((await respuesta).includes('"serverInfo"'), 'el plugin de Chismoso arranca y contesta');
    plugin.kill();

    // La propia API: el lector no abre direcciones privadas, así que no sale a Internet.
    const { RecipeProcess } = await import('/app/api/dist/modules/collection/recipe-process.js');
    const pagina = await new RecipeProcess().readPage(`${API}/health`, new AbortController().signal).catch((e) => ({ error: e.message }));
    comprobar(pagina.problem === 'READ_FAILED', `el lector de webs arranca en su proceso y no abre una dirección interna (${pagina.problem ?? pagina.error})`);
  },

  /** Tres procesos como los del lector, con su memoria llena a la vez. */
  async lecturas() {
    const llenar = 'const a=[];while(process.memoryUsage().heapUsed<430e6)a.push(new Array(1e5).fill(a.length+.5));setTimeout(()=>process.exit(a.length?0:1),5000)';
    const antes = muertes();
    let maximo = 0;
    const reloj = setInterval(() => (maximo = Math.max(maximo, Number(cgroup('memory.current')))), 200);
    const salidas = await Promise.all(
      [1, 2, 3].map(() => new Promise((ok) => spawn('/bin/sh', ['-c', 'exec "$@"', 'sh', process.execPath, '--max-old-space-size=500', '-e', llenar], { env: {}, stdio: 'ignore' }).on('close', ok))),
    );
    clearInterval(reloj);
    comprobar(salidas.every((s) => s === 0) && muertes() === antes, `tres lecturas llenas a la vez: contenedor hasta ${mb(maximo)} MB de ${mb(cgroup('memory.max'))} MB`);
  },

  async claude() {
    const version = execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim();
    comprobar(/Claude Code/.test(version) && process.getuid() === 1000, `claude --version: ${version}, usuario ${process.getuid()}`);
  },
};

await pruebas[prueba]();

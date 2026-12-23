// Navegador de mentira de infra/probar.sh: habla con Caddy por https desde otro
// contenedor. Uso: node cliente.mjs <prueba> <argumentos>. El certificado es propio.
import https from 'node:https';

const { CADDY, SITIO, CORREO, PROBAR_CLAVE } = process.env;
const [prueba, ...datos] = process.argv.slice(2);
const COOKIE = '__Secure-authjs.session-token';
let fallos = 0;
const comprobar = (bien, texto) => {
  console.log(`${bien ? 'bien ' : 'FALLO'}  ${texto}`);
  if (!bien) fallos++;
};

/** Un visitante con sus cookies. `cabeceras` va en todas sus peticiones. */
function visitante(cabeceras = {}) {
  const cookies = new Map();
  const pedir = (method, path, cuerpo) =>
    new Promise((bien, mal) => {
      const headers = { host: SITIO, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...cabeceras };
      if (cuerpo) Object.assign(headers, { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(cuerpo) });
      const req = https.request({ host: CADDY, servername: SITIO.split(':')[0], rejectUnauthorized: false, method, path, headers }, (res) => {
        const puestas = res.headers['set-cookie'] ?? [];
        for (const c of puestas) {
          const [par] = c.split(';');
          const i = par.indexOf('=');
          cookies.set(par.slice(0, i), par.slice(i + 1));
        }
        let texto = '';
        res.on('data', (d) => (texto += d));
        res.on('end', () => bien({ status: res.statusCode, headers: res.headers, puestas, texto }));
      });
      req.on('error', mal);
      req.end(cuerpo);
    });
  const enviar = async (path, campos) => {
    const { csrfToken } = JSON.parse((await pedir('GET', '/auth/csrf')).texto);
    return pedir('POST', path, new URLSearchParams({ csrfToken, ...campos }).toString());
  };
  return { cookies, pedir, entrar: (email, password) => enviar('/auth/callback/credentials', { email, password }), salir: () => enviar('/auth/signout', {}) };
}

/** Lleva a /login: sin sesión no se ve nada. */
const cerrada = (r) => r.status === 307 && new URL(r.headers.location, `https://${SITIO}`).pathname === '/login';

const pruebas = {
  async recorrido() {
    const v = visitante();
    const paginas = ['/', '/rates', '/products', '/settings/users', '/audit'];
    comprobar((await Promise.all(paginas.map((p) => v.pedir('GET', p)))).every(cerrada), 'sin sesión, las pantallas llevan a /login');
    comprobar((await v.pedir('GET', '/api/agent-plans')).status === 401, 'sin sesión, los datos dan 401');
    for (const p of ['/invitacion?token=falso', '/recuperar/confirmar?token=falso']) {
      comprobar((await v.pedir('GET', p)).headers['referrer-policy'] === 'no-referrer', `${p.split('?')[0]} no manda su dirección a nadie`);
    }
    const dentro = await v.entrar(CORREO, PROBAR_CLAVE);
    const cookie = dentro.puestas.find((c) => c.startsWith(`${COOKIE}=`)) ?? '';
    comprobar(/HttpOnly/i.test(cookie) && /Secure/i.test(cookie) && /SameSite=Lax/i.test(cookie), 'se entra por https con la cookie __Secure-');
    const abiertas = await Promise.all(paginas.map((p) => v.pedir('GET', p)));
    comprobar(abiertas.every((r) => r.status === 200), 'con sesión, las pantallas se abren');
    const robada = v.cookies.get(COOKIE);
    await v.salir();
    const ladron = visitante();
    ladron.cookies.set(COOKIE, robada);
    comprobar((await ladron.pedir('GET', '/api/agent-plans/activity')).status === 401, 'al salir, la cookie anterior deja de valer');
  },

  /** Intenta entrar con una contraseña mala; `falsa`, la IP que dice tener. */
  async intentos([correo, veces, esperado, falsa]) {
    const codigos = [];
    for (let i = 1; i <= Number(veces); i++) {
      const v = visitante(falsa ? { 'x-forwarded-for': falsa.replace('N', String(i)), 'x-real-ip': falsa.replace('N', String(i)) } : {});
      const r = await v.entrar(correo, 'mala-a-proposito');
      codigos.push(new URL(r.headers.location, `https://${SITIO}`).searchParams.get('code'));
    }
    comprobar(codigos.at(-1) === esperado, `${veces} intento(s)${falsa ? ` diciendo ser ${falsa}` : ''}: ${codigos.at(-1)}`);
  },

  async abrir() {
    const v = visitante();
    await v.entrar(CORREO, PROBAR_CLAVE);
    console.log(v.cookies.get(COOKIE));
  },

  async seguir([cookie]) {
    const v = visitante();
    v.cookies.set(COOKIE, cookie);
    comprobar((await v.pedir('GET', '/settings/users')).status === 200, 'la sesión abierta antes de parar sigue valiendo');
  },
};

await pruebas[prueba](datos);
process.exitCode = fallos ? 1 : 0;

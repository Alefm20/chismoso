import { describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';

const client = (fetchFn: typeof fetch) => new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: 'token-de-prueba', fetchFn });
const empty = async () => new Response(null, { status: 200 });

// Regresión: GET /profile/preferences responde 200 sin cuerpo cuando no hay
// preferencias guardadas y `res.json()` lanzaba «Unexpected end of JSON input»,
// lo que rompía get_profile con el perfil vacío.
describe('ApiClient · respuesta 200 sin cuerpo', () => {
  it('get devuelve null', async () => {
    expect(await client(empty).get('/profile/preferences')).toBeNull();
  });

  it('post, patch y put devuelven null', async () => {
    const api = client(empty);
    expect(await api.post('/x', { a: 1 })).toBeNull();
    expect(await api.patch('/x', { a: 1 })).toBeNull();
    expect(await api.put('/x', { a: 1 })).toBeNull();
  });

  it('un cuerpo con JSON sigue parseándose, también `null` y otros valores', async () => {
    expect(await client(async () => Response.json({ ok: true })).get('/x')).toEqual({ ok: true });
    expect(await client(async () => Response.json([1, 2])).get('/x')).toEqual([1, 2]);
    expect(await client(async () => new Response('null', { status: 200 })).get('/x')).toBeNull();
  });

  it('un cuerpo que no es JSON sigue siendo un error (no se traga fallos reales)', async () => {
    await expect(client(async () => new Response('<html>', { status: 200 })).get('/x')).rejects.toThrow();
  });

  it('put envía JSON con la clave del cliente', async () => {
    let seen: { method?: string; key?: string | null; body?: unknown } = {};
    await client(async (_url, init) => {
      seen = { method: init?.method, key: new Headers(init?.headers).get('x-client-key'), body: init?.body };
      return Response.json({ ok: true });
    }).put('/profile/skills', { technologyIds: ['a'] });
    expect(seen).toEqual({ method: 'PUT', key: 'k', body: JSON.stringify({ technologyIds: ['a'] }) });
  });

  it('un error HTTP sigue lanzando con el mensaje de la API', async () => {
    const api = client(async () => Response.json({ message: 'nope' }, { status: 409 }));
    await expect(api.get('/x')).rejects.toThrow(/API 409 on GET \/x: nope/);
  });
});

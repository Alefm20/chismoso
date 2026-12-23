// REQ-097: ninguna ruta sin acceso declarado. Recorre los controladores
// registrados (no OpenAPI) y lo compara con lo que atiende el servidor.
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import { isPermissionKey } from '../src/core/auth/permission-registry.js';
import { bootApi } from './auth/helpers.js';
import { realRoutes } from './helpers/real-routes.js';
import { routeAccess } from './helpers/route-access.js';

// Con sesión pero sin permiso concreto: solo lo que cada persona hace con su cuenta.
const SESSION_ROUTES = ['GET /me', 'POST /auth/logout', 'POST /me/password'];

// El permiso de cada ruta del chat, los planes, el cerebro, los avisos, la tienda y los ajustes.
const EXPECTED: Record<string, string> = {
  'GET /agent-plans': 'ia.usar',
  'GET /agent-plans/activity': 'ia.usar',
  'GET /agent-plans/events': 'ia.usar',
  'GET /agent-plans/{id}': 'ia.usar',
  'GET /agent-plans/{id}/events': 'ia.usar',
  'POST /agent-plans': 'ia.usar',
  'POST /agent-plans/{id}/approve': 'ia.aprobar',
  'POST /agent-plans/{id}/cancel': 'ia.usar',
  'POST /agent-plans/{id}/reject': 'ia.usar',
  'GET /agent-runs': 'ia.usar',
  'GET /agent-runs/{id}': 'ia.usar',
  'POST /agent-runs/{id}/suggestions/{index}': 'ia.aprobar',
  'GET /assistant/proposals': 'ia.usar',
  'GET /assistant/proposals/{id}': 'ia.usar',
  'POST /assistant/proposals': 'ia.usar',
  'POST /assistant/proposals/{id}/confirm': 'ia.aprobar',
  'POST /assistant/proposals/{id}/reject': 'ia.usar',
  'GET /assistant/scopes': 'ia.usar',
  'GET /assistant/sessions': 'ia.usar',
  'GET /assistant/sessions/{id}': 'ia.usar',
  'GET /assistant/status': 'ia.usar',
  'GET /assistant/suggestions': 'ia.usar',
  'POST /assistant/sessions': 'ia.usar',
  'POST /assistant/sessions/{id}/attachments': 'ia.usar',
  'POST /assistant/sessions/{id}/messages': 'ia.usar',
  'POST /assistant/web-searches': 'ia.usar',
  'DELETE /assistant/sessions/{id}': 'ia.usar',
  'DELETE /assistant/sessions/{id}/run': 'ia.usar',
  'GET /collection/browser-status': 'canales.ver',
  'GET /goals': 'ia.usar',
  'GET /goals/{id}': 'ia.usar',
  'POST /goals': 'ia.configurar',
  'POST /goals/{id}/pause': 'ia.configurar',
  'POST /goals/{id}/resume': 'ia.configurar',
  'POST /goals/{id}/stop': 'ia.configurar',
  'GET /knowledge/context': 'cerebro.ver',
  'GET /knowledge/export': 'cerebro.ver',
  'GET /knowledge/nodes': 'cerebro.ver',
  'GET /knowledge/nodes/{id}': 'cerebro.ver',
  'GET /knowledge/nodes/{id}/neighbors': 'cerebro.ver',
  'GET /knowledge/overview': 'cerebro.ver',
  'PATCH /knowledge/nodes/{id}': 'cerebro.editar',
  'POST /knowledge/project': 'cerebro.editar',
  'POST /knowledge/proposals': 'ia.usar',
  'GET /notifications': 'avisos.ver',
  'GET /notifications/unread-count': 'avisos.ver',
  'POST /notifications/read-all': 'avisos.ver',
  'POST /notifications/{id}/read': 'avisos.ver',
  'GET /store/products': 'tienda.ver',
  'GET /store/products/{id}/history': 'tienda.ver',
  'GET /store/status': 'tienda.ver',
  'POST /store/sync': 'tienda.configurar',
  'PUT /store/products/{id}/link': 'tienda.configurar',
  'POST /store/products/{id}/product': 'tienda.configurar',
  'DELETE /store/products/{id}/link': 'tienda.configurar',
  'GET /summary': 'empresa.ver',
  'GET /system-settings': 'ia.usar',
  'PUT /system-settings': 'ia.configurar',
  'POST /system-settings/kill-switch': 'ia.configurar',
  'GET /tasks': 'ejecuciones.ver',
};

describe('Permiso de cada ruta (integración)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await bootApi();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('toda ruta declara un permiso conocido o es pública; sin permiso solo está la cuenta propia', () => {
    const routes = routeAccess(app);
    expect(routes.length).toBeGreaterThan(60);
    expect(routes.filter((r) => r.access === null).map((r) => r.route)).toEqual([]);
    expect(routes.filter((r) => r.access === 'sesión').map((r) => r.route)).toEqual(SESSION_ROUTES);
    const unknown = routes.filter((r) => r.access !== 'público' && r.access !== 'sesión' && !isPermissionKey(r.access!));
    expect(unknown).toEqual([]);
  });

  it('las rutas revisadas son exactamente las que atiende el servidor', () => {
    expect(routeAccess(app).map((r) => r.route).sort()).toEqual(realRoutes(app));
  });

  it('chat, planes, cerebro, avisos, tienda y ajustes: cada ruta con su permiso', () => {
    const areas = /^\w+ \/(agent-plans|agent-runs|assistant|collection|goals|knowledge|notifications|store|summary|system-settings|tasks)(\/|$)/;
    const actual = Object.fromEntries(routeAccess(app).filter((r) => areas.test(r.route)).map((r) => [r.route, r.access]));
    expect(actual).toEqual(EXPECTED);
  });

  it('la respuesta del asistente no corre dentro de la transacción de auditoría', () => {
    const send = routeAccess(app).find((r) => r.route === 'POST /assistant/sessions/{id}/messages');
    expect(send?.audit).toBe('servicio');
  });

  it('una ruta sin declarar se detecta', async () => {
    @Controller('olvidada')
    class ForgottenController {
      @Get(':id')
      get() {
        return 'sin permiso';
      }
    }
    const other = (await Test.createTestingModule({ controllers: [ForgottenController] }).compile()).createNestApplication({ logger: false });
    await other.init();
    expect(routeAccess(other)).toMatchObject([{ route: 'GET /olvidada/{id}', access: null }]);
    await other.close();
  });
});

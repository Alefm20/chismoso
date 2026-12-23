import type { INestApplication } from '@nestjs/common';

type Layer = { route?: { path: string; methods: Record<string, boolean> } };

/** Rutas que Express atiende de verdad, estén o no en OpenAPI: 'GET /users/{id}'. */
export function realRoutes(app: INestApplication): string[] {
  const { router } = app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } };
  return router.stack
    .flatMap(({ route }) =>
      route ? Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${route.path.replace(/:(\w+)/g, '{$1}').replace(/(.)\/$/, '$1')}`) : [],
    )
    .sort();
}

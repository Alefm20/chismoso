import { z } from 'zod';
import { DATA_NOTE, day, query } from './tool-input.js';
import type { RegisterTools } from './tool-types.js';

// Tools del estudio de mercado: miden lo que se ofrece, nunca lo vendido. Cuatro leen;
// save_market_report solo crea una tarjeta que confirma una persona.

interface Product {
  id: string;
  brand: string;
  model: string;
}
interface MostOffered {
  day: string;
  total: number;
  items: { rank: number; offers: number; product: Product }[];
}
interface Trends {
  items: { product: Product; series: unknown[] }[];
}

const BASIS = 'Son precios anunciados, no ventas. DATOS_INSUFICIENTES: menos de 3 ofertas, sin cifra. `excluded`: ofertas apartadas (dudosas, agotadas, sin precio, sin tasa) y solicitudes de compra. Da cada cifra con su número de ofertas y su fecha.';
const note = `${DATA_NOTE} ${BASIS}`;

const market = z.string().trim().min(1).max(50).optional().describe('Clave del mercado, de get_market_study: energia, materiales, instalaciones o toners. Sin ella, todos');
const category = z.uuid().optional().describe('Id de la categoría, de get_market_study; incluye las que tenga dentro');
const limit = z.number().int().min(1).max(50).default(10);
const text = (max: number) => z.string().trim().min(1).max(max);

export const registerStudyTools: RegisterTools = (server, api, { ok, fail }, opts) => {
  server.registerTool(
    'get_market_study',
    {
      title: 'Ver el estudio de mercado',
      description: `Da la cobertura del estudio (ofertas que cuentan, vendedores, fechas, fuentes, apartadas y tasas), el precio por medida de cada categoría y qué parte de las ofertas tiene cada competencia. Solo lee. ${BASIS} Empieza por aquí: trae las claves de los mercados y los id de las categorías.`,
      inputSchema: z.object({ market, category }),
      annotations: { readOnlyHint: true },
    },
    async ({ market, category }) => {
      try {
        const [overview, share] = await Promise.all([
          api.get<Record<string, unknown>>(`/study/overview?${query({ market, category })}`),
          api.get<{ total: number; items: unknown[]; unidentified: unknown }>(`/study/share?${query({ market, category, limit: 15 })}`),
        ]);
        return ok({ note, ...overview, share: { competitors: share.total, items: share.items, unidentified: share.unidentified } });
      } catch (err) {
        return fail('No se pudo leer el estudio de mercado', err);
      }
    },
  );

  server.registerTool(
    'get_most_offered',
    {
      title: 'Ver lo más ofrecido',
      description: `Lista los productos con más ofertas, con mínimo, mediana y máximo en USD y por medida. Con \`search\` busca un producto por marca o modelo entre los que tienen ofertas. Solo lee. ${BASIS} Más anuncios no es más ventas.`,
      inputSchema: z.object({ market, category, search: text(100).optional().describe('Palabras de la marca o el modelo'), limit }),
      annotations: { readOnlyHint: true },
    },
    async ({ market, category, search, limit }) => {
      try {
        return ok({ note, ...(await api.get<object>(`/study/most-offered?${query({ market, category, q: search, limit })}`)) });
      } catch (err) {
        return fail('No se pudo leer lo más ofrecido', err);
      }
    },
  );

  server.registerTool(
    'get_trends',
    {
      title: 'Ver la tendencia de precios',
      description: `Da la mediana de hoy de cada producto y su cambio en % frente a hace 7 y 30 días (SUBE, BAJA o ESTABLE), con el día y las ofertas de cada lado. Con \`productId\` trae también la serie de 30 días. Solo lee. ${BASIS} Usa el cambio que devuelve: no lo calcules tú ni expliques la causa como un hecho.`,
      inputSchema: z.object({ market, category, productId: z.uuid().optional().describe('Id del producto, de get_most_offered'), limit }),
      annotations: { readOnlyHint: true },
    },
    async ({ market, category, productId, limit }) => {
      try {
        const res = await api.get<Trends>(`/study/trends?${query({ market, category, productId, limit })}`);
        // La serie de muchos productos a la vez solo llena la conversación.
        return ok({ note, ...res, items: productId ? res.items : res.items.map(({ series: _series, ...item }) => item) });
      } catch (err) {
        return fail('No se pudo leer la tendencia', err);
      }
    },
  );

  server.registerTool(
    'compare_product_market',
    {
      title: 'Comparar un producto con el mercado',
      description: `Compara nuestro precio en la tienda con la mediana de lo que ofrecen los demás: diferencia en %, posición (POR_DEBAJO, EN_LINEA, POR_ENCIMA) y cuántas ofertas son más baratas. Indica \`productId\` o \`product\` (marca o modelo); si hay varios parecidos los devuelve en \`candidates\`: pregunta cuál, no elijas. \`own\` vacío: no lo tenemos unido en la tienda; con \`ownHidden\`, la persona no tiene permiso para verlo. Solo lee. ${BASIS} No recomiendes acordar precios con otras empresas.`,
      inputSchema: z.object({
        productId: z.uuid().optional().describe('Id del producto maestro, de get_most_offered'),
        product: text(100).optional().describe('Marca o modelo, si no tienes el id'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ productId, product }) => {
      try {
        let id = productId;
        if (!id) {
          if (!product) return fail('No se pudo comparar', new Error('indica productId o product'));
          const found = await api.get<MostOffered>(`/study/most-offered?${query({ q: product, limit: 10 })}`);
          if (found.items.length !== 1) {
            return ok({
              note,
              total: found.total,
              candidates: found.items.map(({ product: p, offers }) => ({ id: p.id, brand: p.brand, model: p.model, offers })),
              message: found.items.length === 0 ? 'Ningún producto con ofertas que cuenten coincide.' : 'Hay varios: pregunta cuál.',
            });
          }
          id = found.items[0].product.id;
        }
        return ok({ note, ...(await api.get<object>(`/study/position/${id}`)) });
      } catch (err) {
        return fail('No se pudo comparar el producto', err);
      }
    },
  );

  server.registerTool(
    'save_market_report',
    {
      title: 'Proponer guardar un informe',
      description:
        'Propone guardar un informe de mercado. No guarda nada: aparece una tarjeta y la confirma una persona. Enséñalo antes entero en el chat y úsala solo si la persona quiere guardarlo. En `figures` van las cifras en las que se apoya, copiadas de las tools, con su día y sus ofertas; en `sources`, las páginas citadas, con dirección y fecha. Separa en `body` dato, contexto e hipótesis. Sin teléfonos ni nombres de particulares. Con `waitsFor` "approver", di que la tiene que confirmar otra persona con permiso para aprobar.',
      inputSchema: z.object({
        title: text(200),
        body: text(20_000).describe('El informe, en texto o Markdown'),
        market: z.string().trim().min(1).max(50).nullable().describe('Clave del mercado; null si es de todos'),
        periodFrom: day,
        periodTo: day,
        figures: z
          .array(z.object({ label: text(200), value: text(60).describe('Tal cual la dio la tool: "115.0000"'), unit: text(30).optional().describe('USD, USD/W, %…'), day, offers: z.number().int().min(0).optional() }))
          .max(50),
        sources: z.array(z.object({ title: text(200), url: z.url({ protocol: /^https?$/ }).max(500).optional(), date: day })).max(30).default([]),
      }),
    },
    async (params) => {
      try {
        return ok(await api.post('/assistant/proposals', { tool: 'save_market_report', params, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) }));
      } catch (err) {
        return fail('No se pudo crear la propuesta', err);
      }
    },
  );
};

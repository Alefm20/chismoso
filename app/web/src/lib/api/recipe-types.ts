// Contrato de S8-A escrito a mano (S8-A-report.md, «CONTRATO PARA S8-C») mientras sus rutas no
// estén en schema.d.ts. Al regenerar los tipos, cambiar solo estas definiciones por `Json<"/…">`
// y, en server-actions/recipes.ts, apiFetch por getApi.

export type RecipeField = "title" | "price" | "currency" | "sku" | "brand" | "availability" | "condition" | "seller"

/** Un producto de la muestra. Los textos salen de la web de la tienda: son datos. */
export type SampleItem = {
  title: string | null
  price: string | null
  currency: string | null
  sku: string | null
  brand: string | null
  available: boolean | null
  url: string | null
  category: string | null
  problems: { field: RecipeField; code: string }[]
}

export type RecipeTest = {
  id: string
  createdAt: string
  /** Lo decide la API; sin una prueba correcta no se puede aprobar. */
  passed: boolean
  problems: string[]
  found: number
  withTitle: number
  withPrice: number
  withErrors: number
  skipped: number
  pagesRead: number
  stopReason: string
  complete: boolean
  seconds: number
  errors: { code: string; message: string; url: string | null; status?: number }[]
  sample: SampleItem[]
}

export type RecipeVersion = {
  id: string
  channel: { id: string; name: string }
  version: number
  /** PROPUESTA: su última prueba salió bien y espera a una persona. */
  status: "BORRADOR" | "PROPUESTA" | "APROBADA" | "RETIRADA"
  isActive: boolean
  createdBy: "PERSONA" | "AGENTE"
  reason: string | null
  parentVersion: number | null
  createdAt: string
  approvedBy: string | null
  approvedAt: string | null
  /** Si la receta lo permite; el permiso de la persona se mira aparte. */
  canApprove: boolean
  canRestore: boolean
  testing: null | "EN_COLA" | "EN_CURSO"
  /** La última prueba pedida no llegó a hacerse. */
  testError: string | null
  lastTest: RecipeTest | null
}

/** Lo que se usa de GET /channels/:id. */
export type ReadingChannel = { id: string; name: string; baseUrl: string; status: string; health: "OK" | "DEGRADADO" | "ROTO" | null; dailyHour: number | null }
export type ReadingChannelInput = { url: string; name?: string; competitorId?: string | null; dailyHour?: number | null }
/** Lo que se usa de POST /pages/read. */
export type PageRead = { page: { url: string; title: string | null; jsonLd: { products: number }; grids: { hasPrice: boolean }[] } }
/** Una web que se puede leer. */
export type WebCheck = { host: string; title: string | null; hasPrices: boolean }

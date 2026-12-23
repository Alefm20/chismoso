// @vitest-environment node
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sourceFiles, SRC } from "@/lib/session/source-files.test-data"
import { TEST_SECRET } from "@/lib/session/session.test-data"

// Las server actions son endpoints públicos: cualquiera puede llamarlas. Aquí se busca todo
// «use server» de src y se comprueba que cada acción, con parámetros válidos y sin sesión,
// lleva a /login sin llamar a la API.
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

/** Las únicas que funcionan sin sesión: entrar, salir y recuperar el acceso. */
const PUBLIC_ACTIONS = ["loginAction", "logoutAction", "requestResetAction", "confirmResetAction", "acceptInvitationAction"].map((name) => `lib/actions/auth.ts ${name}`)

const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
/** Parámetros válidos de cada acción que los pide: con uno malo contestaría antes de mirar la sesión. */
const ARGS: Record<string, unknown[]> = {
  changePasswordAction: [{ currentPassword: "clave-vieja-1", newPassword: "clave-nueva-1" }],
  inviteUser: [{ email: "ana@example.com", roleId: ID }],
  cancelInvitation: [ID],
  updateUser: [ID, { status: "ACTIVO" }],
  createResetLink: [ID],
  createRole: [{ name: "Prueba", permissions: ["tasas.ver"] }],
  updateRole: [ID, { name: "Prueba" }],
  archiveRole: [ID],
  listAudit: [{ page: 1, pageSize: 25 }],
  listRates: [{ page: 1, pageSize: 25 }],
  convertAmount: [{ amount: "10", from: "USD", to: "CUP", date: "2026-12-23", series: "BCC" }],
  createRate: [{ seriesKey: "BCC", from: "USD", date: "2026-12-23", rate: "420" }],
  updateRate: [ID, "420"],
  setRateUsage: ["MERCADO", "BCC"],
  listProducts: [{ page: 1, pageSize: 25 }],
  getProduct: [ID],
  createProduct: [{ sku: "A1", name: "Prueba", stockOnHand: "1", masterProductId: null }],
  updateProduct: [ID, { name: "Prueba" }],
  archiveProduct: [ID],
  listModels: [{ page: 1, pageSize: 25 }],
  createModel: [{ categoryId: ID, brand: "Demo", model: "X", aliases: [], attributes: {} }],
  updateModel: [ID, { brand: "Demo" }],
  createCategory: [{ marketKey: "energia", parentId: null, name: "Prueba" }],
  renameCategory: [ID, "Prueba"],
  archiveCategory: [ID],
  updateMarket: ["energia", { name: "Prueba" }],
  commitImport: [ID, true],
  listCompetitors: [{ page: 1, pageSize: 25 }],
  getCompetitor: [ID],
  createCompetitor: [{ name: "Prueba" }],
  updateCompetitor: [ID, { name: "Prueba" }],
  archiveCompetitor: [ID],
  readContacts: [ID],
  createContact: [ID, { name: "Prueba" }],
  updateContact: [ID, ID, { name: "Prueba" }],
  archiveContact: [ID, ID],
  createChannel: [{ name: "Prueba" }],
  listOffers: [{ page: 1, pageSize: 25 }],
  getOffer: [ID],
  createOffer: [{ channelId: ID, title: "Prueba" }],
  updateOffer: [ID, { price: "10", currency: "USD" }],
  archiveOffer: [ID],
  readSeller: [ID],
  getProductMarket: [ID],
  checkWeb: ["https://demo.example/"],
  createReadingChannel: [{ url: "https://demo.example/" }],
  getReading: [ID],
  getVersionRecipe: [ID],
  testVersion: [ID],
  approveVersion: [ID, ID, 6],
  restoreVersion: [ID],
  getMatchQueue: [{ page: 1, pageSize: 1 }],
  confirmMatch: [ID],
  rejectMatch: [ID],
  chooseMatch: [ID, ID, false],
  commitMarketImport: [ID, false],
  getCollectionChannel: [ID],
  updateCollectionChannel: [ID, { status: "PAUSADO" }],
  archiveCollectionChannel: [ID],
  listRuns: [{ page: 1, pageSize: 25 }],
  requestRun: [ID],
  cancelRun: [ID],
  listStoreProducts: [{ page: 1, pageSize: 25 }],
  getStoreHistory: [ID, 30],
  linkStoreProduct: [ID, ID],
  createFromStore: [ID],
  unlinkStoreProduct: [ID],
  getStudyOverview: [{}],
  getMostOffered: [{}],
  getStudyTrends: [{}],
  getStudyShare: [{}],
  getStudyPosition: [ID],
  listStudyReports: [{}],
  getStudyReport: [ID],
  createGoal: [{ title: "Prueba" }],
  createScheduledAgent: [{ kind: "VIGILAR_PRECIOS", title: "Prueba", schedule: { hour: 9, weekdays: [1] }, budget: { maxTurns: 15, tokensPerDay: 100000 } }],
  pauseGoal: [ID],
  resumeGoal: [ID],
  stopGoal: [ID],
  decideSuggestion: [ID, 0, "ACCEPTED"],
  getAssistantSession: [ID],
  getAssistantSuggestions: ["all"],
  createAssistantSession: [{ scope: "all" }],
  confirmProposal: [ID],
  rejectProposal: [ID],
  deleteAssistantSession: [ID],
  cancelAssistantRun: [ID],
  listKnowledgeNodes: [{ limit: 10, offset: 0 }],
  getKnowledgeNode: [ID],
  getKnowledgeNeighbors: [ID, 1, false],
  curateKnowledgeNode: [ID, { decision: "CONFIRM" }],
  markNotificationRead: [ID],
  updateSystemSettings: [{ budgets: {} }],
  setKillSwitch: [true],
}

const DIRECTIVE = /^[ \t]*(["'])use server\1/m
const COMMENTS = /^(?:\s|\/\/.*|\/\*[^]*?\*\/)*/
const files = sourceFiles().filter((f) => DIRECTIVE.test(readFileSync(join(SRC, f), "utf8")))
const load = async (file: string) => (await import(join(SRC, file))) as Record<string, (...args: unknown[]) => Promise<unknown>>

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("server actions", () => {
  it("se encuentran los archivos", () => expect(files).toEqual(expect.arrayContaining(["lib/actions/account.ts", "lib/actions/auth.ts", "server-actions/access.ts"])))

  // Una acción suelta dentro de un componente no se puede llamar desde aquí.
  it.each(files)("%s declara «use server» al principio, para todo el archivo", (file) => {
    const source = readFileSync(join(SRC, file), "utf8")
    expect(source.replace(COMMENTS, "")).toMatch(/^(["'])use server\1/)
    expect(source.match(new RegExp(DIRECTIVE, "gm"))).toHaveLength(1)
  })

  it("las públicas existen", async () => {
    expect(Object.keys(await load("lib/actions/auth.ts")).map((name) => `lib/actions/auth.ts ${name}`).sort()).toEqual([...PUBLIC_ACTIONS].sort())
  })

  it.each(files)("%s: sin sesión lleva a /login y no se llama a la API", async (file) => {
    const fetchMock = vi.fn(async () => Response.json({ secreto: true }))
    vi.stubGlobal("fetch", fetchMock)
    for (const [name, action] of Object.entries(await load(file))) {
      if (PUBLIC_ACTIONS.includes(`${file} ${name}`)) continue
      if (action.length > 0) expect(ARGS, `añade a ARGS parámetros válidos para ${name}`).toHaveProperty(name)
      const outcome = await action(...(ARGS[name] ?? [])).then(
        (r) => `${name} respondió sin sesión: ${JSON.stringify(r)}`,
        (e: { digest?: string }) => e.digest ?? String(e),
      )
      expect(outcome, name).toMatch(/^NEXT_REDIRECT.*\/login/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

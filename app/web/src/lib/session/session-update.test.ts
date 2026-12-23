// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Auth } from "@auth/core"
import { LUIS, sessionCookie, TEST_SECRET } from "./session.test-data"

const NAME = "authjs.session-token"
const URL_BASE = "http://localhost:3000/auth"

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => vi.unstubAllEnvs())

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0])

// La ruta /auth/session está cerrada (route.test.ts). Esta es la segunda barrera: aunque una
// petición llegara a Auth.js, no firma una cookie nueva. Si lo hiciera duraría siete días más,
// y si copiara lo que manda el navegador reviviría una anulada (la API compara su `sv`).
it.each([
  ["nada", undefined],
  ["su número de sesión", { sv: 99, user: { sessionVersion: 99 } }],
  ["la persona", { userId: LUIS, user: { id: LUIS }, sub: LUIS }],
  ["la versión del token", { v: 2 }],
])("actualizar la sesión no emite otra cookie, aunque se mande %s", async (_what, data) => {
  const { authConfig } = await import("./auth-config")
  const config = authConfig as unknown as Parameters<typeof Auth>[1]
  const csrf = await Auth(new Request(`${URL_BASE}/csrf`), config)
  const { csrfToken } = (await csrf.json()) as { csrfToken: string }
  const res = await Auth(
    new Request(`${URL_BASE}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: [...cookiesOf(csrf), await sessionCookie()].join("; ") },
      body: JSON.stringify({ csrfToken, data }),
    }),
    config,
  )
  expect(cookiesOf(res).filter((c) => c.startsWith(NAME))).toEqual([`${NAME}=`])
})

it("leerla tampoco", async () => {
  const { authConfig } = await import("./auth-config")
  const res = await Auth(new Request(`${URL_BASE}/session`, { headers: { cookie: await sessionCookie() } }), authConfig as unknown as Parameters<typeof Auth>[1])
  expect(cookiesOf(res).filter((c) => c.startsWith(NAME))).toEqual([`${NAME}=`])
})

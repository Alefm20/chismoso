// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Auth } from "@auth/core"
import { decode } from "@auth/core/jwt"
import { ANA, LUIS, sessionCookie, TEST_SECRET } from "./session.test-data"

const NAME = "authjs.session-token"
const URL_BASE = "http://localhost:3000/auth"

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => vi.unstubAllEnvs())

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0])

// Auth.js deja que el navegador mande datos a POST /auth/session (trigger «update»). La API
// anula una cookie comparando su `sv`: si se copiara lo que llega, una anulada reviviría.
it.each([
  ["su número de sesión", { sv: 99, user: { sessionVersion: 99 } }],
  ["la persona", { userId: LUIS, user: { id: LUIS }, sub: LUIS }],
  ["la versión del token", { v: 2 }],
])("el navegador no puede cambiar %s", async (_what, data) => {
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
  expect(await res.json()).toMatchObject({ user: { id: ANA } })
  const emitted = cookiesOf(res).find((c) => c.startsWith(`${NAME}=`))!.slice(NAME.length + 1)
  const token = (await decode({ token: emitted, secret: TEST_SECRET, salt: NAME })) as Record<string, unknown>
  expect({ userId: token.userId, v: token.v, sv: token.sv }).toEqual({ userId: ANA, v: 1, sv: 1 })
  expect(token).not.toHaveProperty("user")
  expect(token).not.toHaveProperty("sub")
})

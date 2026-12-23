import { beforeEach, describe, expect, it, vi } from "vitest"

const GET = vi.fn()
const PATCH = vi.fn()
const redirect = vi.fn()
vi.mock("@/lib/api/client", async () => {
  const real = await vi.importActual<typeof import("@/lib/api/client")>("@/lib/api/client")
  return { ...real, api: { GET, PATCH, POST: vi.fn() } }
})
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

const { connectGmail, listContactMessages, listMailContacts, markMessageRead } = await import("./mail")
const { getDraftEvents } = await import("./communications")

const ok = (data: unknown) => ({ data, response: new Response() })
const UUID = "3f1c2b4e-8a6d-4c1e-9b2a-1d2e3f4a5b6c"

beforeEach(() => {
  GET.mockReset()
  PATCH.mockReset()
  redirect.mockReset()
})

describe("connectGmail", () => {
  it("redirige solo a https://accounts.google.com", async () => {
    GET.mockResolvedValue(ok({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }))
    await connectGmail()
    expect(redirect).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1")
  })

  it.each([
    "https://evil.example/accounts.google.com",
    "http://accounts.google.com/auth",
    "https://accounts.google.com.evil.example/",
    "javascript:alert(1)",
    "no es una url",
  ])("rechaza %s", async (url) => {
    GET.mockResolvedValue(ok({ url }))
    expect(await connectGmail()).toEqual({ error: "URL de consentimiento inesperada" })
    expect(redirect).not.toHaveBeenCalled()
  })
})

describe("validación de parámetros", () => {
  it("rechaza ids no uuid sin llamar a la API", async () => {
    expect((await listContactMessages("../x")).error).toBe("Parámetros no válidos")
    expect((await markMessageRead("nope", true)).error).toBe("Parámetros no válidos")
    expect((await getDraftEvents("nope")).error).toBe("Parámetros no válidos")
    expect(GET).not.toHaveBeenCalled()
    expect(PATCH).not.toHaveBeenCalled()
  })

  it("rechaza cursor > 500, q > 200 y filtros desconocidos", async () => {
    expect((await listContactMessages(UUID, "c".repeat(501))).error).toBe("Parámetros no válidos")
    expect((await listMailContacts({ q: "q".repeat(201) })).error).toBe("Parámetros no válidos")
    expect(
      (await listMailContacts({ filter: "bogus" as never })).error,
    ).toBe("Parámetros no válidos")
    expect(GET).not.toHaveBeenCalled()
  })

  it("acepta parámetros válidos", async () => {
    GET.mockResolvedValue(ok({ items: [], nextCursor: null }))
    expect((await listContactMessages(UUID, "abc")).error).toBeNull()
    expect((await listMailContacts({ q: "acme", filter: "unread" })).error).toBeNull()
  })
})

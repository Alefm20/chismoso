import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { Interview, InterviewProposal } from "@/lib/api/interview-types"

type R = { error: string | null; data?: unknown; otherCompany?: boolean; channels?: unknown[] }
const createInterview = vi.fn<(b: Record<string, unknown>) => Promise<R>>(async () => ({ error: null, data: {} }))
const updateInterview = vi.fn<(id: string, b: Record<string, unknown>) => Promise<R>>(async () => ({ error: null, data: {} }))
const cancelInterview = vi.fn(async () => ({ error: null }))
const markInterviewDone = vi.fn(async () => ({ error: null }))
const confirmProposal = vi.fn<(id: string, b: Record<string, unknown>) => Promise<R>>(async () => ({ error: null, data: {} }))
const discardProposal = vi.fn(async () => ({ error: null }))
const prepareThankYou = vi.fn<(id: string, c?: string) => Promise<R>>(async () => ({ error: null, data: { draftId: "d1" } }))
vi.mock("@/server-actions/interviews", () => ({
  createInterview, updateInterview, cancelInterview, markInterviewDone, confirmProposal, discardProposal, prepareThankYou,
}))
// next/navigation con estado de URL real (useSearchParams reactivo).
const nav = vi.hoisted(() => {
  let params = new URLSearchParams()
  const listeners = new Set<() => void>()
  return {
    set(q: string) { params = new URLSearchParams(q); listeners.forEach((l) => l()) },
    get: () => params,
    subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l) },
    refresh: vi.fn(),
  }
})
vi.mock("next/navigation", async () => {
  const React = await import("react")
  return {
    useRouter: () => ({
      refresh: nav.refresh,
      replace: (url: string) => nav.set(url.split("?")[1] ?? ""),
    }),
    usePathname: () => "/interviews",
    useSearchParams: () => {
      const q = React.useSyncExternalStore(nav.subscribe, () => nav.get().toString(), () => "")
      return React.useMemo(() => new URLSearchParams(q), [q])
    },
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { InterviewCalendar } = await import("./interview-calendar")
const { ProposalsList } = await import("./proposals-list")
const { InterviewDetail } = await import("./interview-detail")
const { InterviewFormDialog } = await import("./interview-form-dialog")

const APP = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const apps = [{ id: APP, label: "Acme · Dev" }, { id: OTHER, label: "Otra · QA" }]

const interview: Interview = {
  id: "33333333-3333-4333-8333-333333333333", applicationId: APP, startsAt: "2099-12-10T09:00:00.000Z", timeZone: "America/Caracas",
  durationMin: 45, type: "VIDEO", meetingUrl: null, address: null, interviewerName: "Ana", interviewerRole: null, interviewerEmail: null,
  round: null, notes: null, prepNotes: null, status: "SCHEDULED", icsSequence: 2, icsDownloadedSequence: 1,
  createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z",
  application: { id: APP, stage: "INTERVIEW", companyId: "c", companyName: "Acme", jobTitle: "Dev" },
}
const proposal: InterviewProposal = {
  id: "44444444-4444-4444-8444-444444444444", status: "PENDING", gmailMessageId: "g1", companyId: "c", suggestedApplicationId: APP, interviewId: null,
  startsAt: "2099-12-10T09:00:00.000Z", timeZone: "Europe/Madrid", durationMin: 30, type: "VIDEO", meetingUrl: "https://meet.example.com/a",
  address: null, interviewerName: null, interviewerEmail: "ana@acme.com", subject: "<img src=x onerror=alert(1)> Entrevista", evidence: "<script>alert(1)</script> el martes a las 10", createdAt: "2026-11-30T10:00:00Z",
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el) })

const NOW = new Date("2099-12-05T10:00:00.000Z")
const setup = (over: Partial<React.ComponentProps<typeof InterviewCalendar>> = {}, query = "") => {
  nav.set(query)
  return render(
    <InterviewCalendar interviews={[interview]} proposals={[]} applications={apps} personZone="Europe/Madrid" now={NOW} {...over} />,
  )
}

describe("InterviewCalendar", () => {
  it("sin entrevistas se ve la cuadrícula y el estado vacío con «Nueva entrevista»", () => {
    setup({ interviews: [] })
    expect(screen.getByRole("grid")).toBeTruthy()
    expect(screen.getByText("Aún no tienes entrevistas")).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Nueva entrevista" }).length).toBeGreaterThan(0)
  })

  it("sin candidaturas el estado vacío enlaza a Candidaturas y no se puede crear", () => {
    setup({ interviews: [], applications: [] })
    expect(screen.getByRole("link", { name: /Ir a Candidaturas/ }).getAttribute("href")).toBe("/applications")
    expect((screen.getByRole("button", { name: "Nueva entrevista" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("la entrevista cae en su día según la zona de la persona (20:00Z: Caracas 10 dic; Auckland 11 dic)", () => {
    const late = { ...interview, startsAt: "2099-12-10T20:00:00.000Z" }
    const { unmount } = setup({ personZone: "America/Caracas", interviews: [late] }, "date=2099-12-10")
    expect(screen.getByRole("gridcell", { name: /10 de diciembre de 2099, 1 entrevista/ })).toBeTruthy()
    unmount()
    setup({ personZone: "Pacific/Auckland", interviews: [late] }, "date=2099-12-10")
    expect(screen.getByRole("gridcell", { name: /11 de diciembre de 2099, 1 entrevista/ })).toBeTruthy()
    expect(screen.getByRole("gridcell", { name: /10 de diciembre de 2099$/ })).toBeTruthy()
  })

  it("seleccionar abre el panel con datos, horas en las dos zonas y acciones; cancelar pide confirmación", async () => {
    setup({}, "date=2099-12-10")
    await click(within(screen.getByRole("grid")).getByRole("button", { name: /Acme · Dev/ }))
    const panel = screen.getByRole("complementary")
    expect(panel.textContent).toMatch(/En la zona de la entrevista:.*America\/Caracas/)
    expect(panel.textContent).toMatch(/45 min/)
    expect(panel.textContent).toMatch(/Ana/)
    expect(panel.textContent).toMatch(/Falta el enlace/)
    expect(screen.getByRole("link", { name: /Ver detalle completo/ }).getAttribute("href")).toBe(`/interviews/${interview.id}`)
    expect(nav.get().get("event")).toBe(interview.id)
    await click(screen.getByRole("button", { name: /Cancelar la entrevista/ }))
    expect(cancelInterview).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("el panel incluye «Añadir al calendario» (.ics) y avisa si cambió desde la última descarga", async () => {
    setup({}, `date=2099-12-10&event=${interview.id}`)
    const link = screen.getByText("Añadir al calendario").closest("a") as HTMLElement
    expect(link.getAttribute("href")).toBe(`/api/interviews/${interview.id}/ics`)
    expect(screen.getByText(/Cambió desde tu última descarga/)).toBeTruthy()
  })

  it("al cambiar de vista con una entrevista seleccionada, date pasa a su día", async () => {
    setup({}, `date=2099-12-30&event=${interview.id}`)
    await click(screen.getByRole("tab", { name: "Semana" }))
    expect(nav.get().get("view")).toBe("week")
    expect(nav.get().get("date")).toBe("2099-12-10")
  })

  it("↑/↓ en el panel pasan a la entrevista anterior/siguiente del periodo", async () => {
    const second = { ...interview, id: "66666666-6666-4666-8666-666666666666", startsAt: "2099-12-12T09:00:00.000Z", application: { ...interview.application, companyName: "Beta" } }
    setup({ interviews: [interview, second] }, `date=2099-12-10&event=${interview.id}`)
    const panel = screen.getByRole("complementary")
    fireEvent.keyDown(panel, { key: "ArrowDown" })
    expect(nav.get().get("event")).toBe(second.id)
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "ArrowUp" })
    expect(nav.get().get("event")).toBe(interview.id)
  })

  it("pulsar un hueco abre «Nueva entrevista» con la fecha prerrellenada (Mes -> 09:00)", async () => {
    setup({ interviews: [] }, "date=2099-12-10")
    await click(screen.getByRole("gridcell", { name: /15 de diciembre de 2099/ }))
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect((screen.getByLabelText("Fecha y hora") as HTMLInputElement).value).toBe("2099-12-15T09:00")
  })

  it("hueco en Semana crea con la hora de la franja", async () => {
    setup({ interviews: [] }, "view=week&date=2099-12-15")
    const cell = screen.getByRole("gridcell", { name: /15 de diciembre de 2099/ })
    await act(async () => { fireEvent.click(cell, { clientY: 14 * 48 + 5 }) })
    expect((screen.getByLabelText("Fecha y hora") as HTMLInputElement).value).toBe("2099-12-15T14:00")
  })

  it("un event inexistente no rompe y se limpia de la URL", () => {
    setup({}, "date=2099-12-10&event=no-existe")
    expect(screen.getByRole("grid")).toBeTruthy()
    expect(nav.get().get("event")).toBeNull()
  })

  it.each(["tab=detected", "panel=detected"])("?%s abre las entrevistas detectadas", (q) => {
    setup({ proposals: [proposal] }, q)
    expect(screen.getByRole("button", { name: "Confirmar" })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Volver/ })).toBeTruthy()
  })

  it("el aviso de detectadas abre el panel y «Volver» lo cierra", async () => {
    setup({ proposals: [proposal] })
    await click(screen.getByRole("button", { name: /Revisar/ }))
    expect(nav.get().get("panel")).toBe("detected")
    await click(screen.getByRole("button", { name: /Volver/ }))
    expect(nav.get().get("panel")).toBeNull()
  })

  it("«Próximas» selecciona y navega a la fecha de la entrevista", async () => {
    setup({})
    await click(within(screen.getByRole("region", { name: "Próximas" })).getByRole("button", { name: /Acme · Dev/ }))
    expect(nav.get().get("event")).toBe(interview.id)
    expect(nav.get().get("date")).toBe("2099-12-10")
  })

  it("el enlace de reunión solo es clicable si es http/https", async () => {
    setup({ interviews: [{ ...interview, meetingUrl: "javascript:alert(1)" }] }, `date=2099-12-10&event=${interview.id}`)
    expect(screen.queryByRole("link", { name: /Unirse/ })).toBeNull()
    cleanup()
    setup({ interviews: [{ ...interview, meetingUrl: "https://meet.example.com/x" }] }, `date=2099-12-10&event=${interview.id}`)
    const a = screen.getByRole("link", { name: /Unirse/ })
    expect(a.getAttribute("rel")).toBe("noopener noreferrer")
    expect(a.getAttribute("target")).toBe("_blank")
  })
})

describe("InterviewFormDialog", () => {
  it("valida en cliente: candidatura obligatoria, con role=alert y aria-invalid", async () => {
    render(<InterviewFormDialog open onOpenChange={() => {}} mode="create" applications={apps} personZone="Europe/Madrid" />)
    await click(screen.getByRole("button", { name: "Crear entrevista" }))
    expect(createInterview).not.toHaveBeenCalled()
    const select = screen.getByLabelText("Candidatura")
    expect(select.getAttribute("aria-invalid")).toBe("true")
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0)
  })

  it("avisa de MISSING_MEETING_URL en videollamada sin enlace pero permite guardar", async () => {
    render(<InterviewFormDialog open onOpenChange={() => {}} mode="create" applications={apps} fixedApplicationId={APP} personZone="Europe/Madrid" />)
    expect(screen.getByRole("status").textContent).toMatch(/Falta el enlace/)
    fireEvent.change(screen.getByLabelText("Fecha y hora"), { target: { value: "2099-12-10T10:00" } })
    await click(screen.getByRole("button", { name: "Crear entrevista" }))
    expect(createInterview).toHaveBeenCalledTimes(1)
    const body = createInterview.mock.calls[0][0]
    expect(body.startsAt).toBe("2099-12-10T09:00:00.000Z")
    expect(body.applicationId).toBe(APP)
  })

  it("una entrevista DONE solo permite editar notas", async () => {
    render(<InterviewFormDialog open onOpenChange={() => {}} mode="edit" interview={{ ...interview, status: "DONE" }} applications={apps} />)
    expect((screen.getByLabelText("Tipo") as HTMLSelectElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText("Notas"), { target: { value: "bien" } })
    await click(screen.getByRole("button", { name: "Guardar cambios" }))
    expect(updateInterview).toHaveBeenCalledWith(interview.id, { notes: "bien" })
  })

  it("candidatura de otra empresa: muestra el 400 y ofrece «Confirmar igualmente» con allowOtherCompany", async () => {
    confirmProposal.mockResolvedValueOnce({ error: "application belongs to another company; send allowOtherCompany: true", otherCompany: true })
    render(<InterviewFormDialog open onOpenChange={() => {}} mode="confirm" proposal={proposal} applications={apps} personZone="Europe/Madrid" />)
    fireEvent.change(screen.getByLabelText("Candidatura"), { target: { value: OTHER } })
    await click(screen.getByRole("button", { name: "Confirmar entrevista" }))
    expect(screen.getByRole("alert").textContent).toMatch(/another company/)
    expect(confirmProposal.mock.calls[0][1]).not.toHaveProperty("allowOtherCompany")
    await click(screen.getByRole("button", { name: "Confirmar igualmente" }))
    expect(confirmProposal.mock.calls[1][1]).toMatchObject({ applicationId: OTHER, allowOtherCompany: true })
  })
})

describe("ProposalsList", () => {
  it("muestra asunto y evidencia como texto escapado (RULE-009), sin HTML inyectado", () => {
    const { container } = render(<ProposalsList proposals={[proposal]} applications={apps} personZone="Europe/Madrid" />)
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("script")).toBeNull()
    expect(screen.getByText(/<img src=x onerror=alert\(1\)> Entrevista/)).toBeTruthy()
    expect(container.textContent).toContain("<script>alert(1)</script>")
  })

  it("destaca la confianza baja y descartar pide confirmación", async () => {
    render(<ProposalsList proposals={[{ ...proposal, startsAt: null }]} applications={apps} />)
    expect(screen.getByText(/Faltan datos: revísala/)).toBeTruthy()
    await click(screen.getByRole("button", { name: "Descartar" }))
    expect(discardProposal).not.toHaveBeenCalled()
    await click(screen.getByRole("button", { name: "Sí, descartar" }))
    expect(discardProposal).toHaveBeenCalledWith(proposal.id)
  })

  it("confirmar abre el diálogo prerrellenado con la candidatura sugerida", async () => {
    render(<ProposalsList proposals={[proposal]} applications={apps} personZone="Europe/Madrid" />)
    await click(screen.getByRole("button", { name: "Confirmar" }))
    expect((screen.getByLabelText("Candidatura") as HTMLSelectElement).value).toBe(APP)
    expect((screen.getByLabelText("Enlace de la videollamada") as HTMLInputElement).value).toBe("https://meet.example.com/a")
  })
})

const prep = {
  interviewId: interview.id,
  company: { source: "Company (ficha guardada)", data: { name: "Acme" } },
  enrichment: null, job: null,
  application: { source: "Application", data: { id: APP, stage: "INTERVIEW", createdAt: "2026-11-01T00:00:00Z" } },
  resume: null,
  mailThread: { source: "MailMessage (correos)", data: [] },
  notes: { source: "Interview (notas de la persona)", data: { notes: null, prepNotes: null } },
}

describe("InterviewDetail", () => {
  it("muestra la procedencia de cada bloque y el aviso de cambio desde la última descarga", () => {
    render(<InterviewDetail interview={interview} prep={prep} applications={apps} personZone="Europe/Madrid" />)
    expect(screen.getByText(/Procedencia: Company \(ficha guardada\)/)).toBeTruthy()
    expect(screen.getByText(/Cambió desde tu última descarga/)).toBeTruthy()
    const link = screen.getByText("Añadir al calendario").closest("a") as HTMLElement
    expect(link.getAttribute("href")).toBe(`/api/interviews/${interview.id}/ics`)
    expect(screen.queryByRole("button", { name: "Preparar agradecimiento" })).toBeNull()
  })

  it("sin descarga previa no avisa de cambios", () => {
    render(<InterviewDetail interview={{ ...interview, icsDownloadedSequence: null }} prep={prep} applications={apps} />)
    expect(screen.queryByText(/Cambió desde tu última descarga/)).toBeNull()
  })

  it("«Preparar agradecimiento» solo en DONE; con 409 elige canal y reintenta; enlaza al borrador", async () => {
    const channels = [{ id: OTHER, type: "EMAIL", value: "ana@acme.com", personName: "Ana", role: null }]
    prepareThankYou.mockResolvedValueOnce({ error: "elige canal", channels })
    render(<InterviewDetail interview={{ ...interview, status: "DONE" }} prep={prep} applications={apps} />)
    await click(screen.getByRole("button", { name: "Preparar agradecimiento" }))
    expect(prepareThankYou).toHaveBeenCalledWith(interview.id, undefined)
    fireEvent.change(screen.getByLabelText("¿A quién va el agradecimiento?"), { target: { value: OTHER } })
    await click(screen.getByRole("button", { name: "Crear borrador con este canal" }))
    expect(prepareThankYou).toHaveBeenLastCalledWith(interview.id, OTHER)
    expect(screen.getByRole("link", { name: /Ver el borrador en Comunicaciones/ }).getAttribute("href")).toBe("/communications")
  })

  it("muestra el CV realmente enviado, con descarga y enlace a la candidatura; sin envío lo dice", () => {
    const sentResume = {
      source: "ApplicationArtifact (CV adjunto del intento de envío SENT)",
      data: { attemptId: "t1", sentAt: "2026-11-20T10:00:00Z", artifactId: "x", kind: "CV_PDF", version: 2, sha256: "ab".repeat(32), filename: "cv.pdf", downloadPath: `/api/applications/${APP}/artifacts/x/file`, applicationPath: `/applications/${APP}` },
    }
    const { unmount } = render(<InterviewDetail interview={interview} prep={{ ...prep, sentResume }} applications={apps} />)
    expect(screen.getByRole("link", { name: /Descargar el CV enviado/ }).getAttribute("href")).toBe(`/api/applications/${APP}/artifacts/x/file`)
    expect(screen.getByRole("link", { name: /Ver la candidatura/ }).getAttribute("href")).toBe(`/applications/${APP}`)
    expect(screen.getByText(/v2/)).toBeTruthy()
    unmount()
    render(<InterviewDetail interview={interview} prep={{ ...prep, sentResume: null }} applications={apps} />)
    expect(screen.getByText("CV enviado")).toBeTruthy()
    expect(screen.queryByRole("link", { name: /Descargar el CV enviado/ })).toBeNull()
  })
})

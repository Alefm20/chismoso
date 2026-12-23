import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { ResumeSection } from "./resume-section"
import type { ResumeDocument } from "@/lib/api/profile-types"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

afterEach(cleanup)

const resume: ResumeDocument = {
  id: "r1",
  profileId: "p1",
  version: 1,
  filePath: "cv.pdf",
  fileHash: "hash",
  format: "pdf",
  sizeBytes: 1024,
  createdAt: "2026-11-02T00:00:00.000Z",
}

describe("ResumeSection date formatting", () => {
  it("formats the date with a fixed locale instead of the runtime's implicit locale", () => {
    const spy = vi.spyOn(Date.prototype, "toLocaleDateString")

    render(<ResumeSection resumes={[resume]} />)

    expect(screen.getByText("v1")).toBeTruthy()
    expect(spy).toHaveBeenCalled()
    for (const call of spy.mock.calls) {
      expect(call[0]).toBeTruthy()
    }

    spy.mockRestore()
  })
})

describe("ResumeSection historial", () => {
  it("distingue lo subido de lo generado, con su enfoque", () => {
    render(<ResumeSection resumes={[{ ...resume, id: "r2", version: 2, source: "GENERATED", content: { plan: { approach: "Frontend Vue" } } }, { ...resume, source: "UPLOADED" }]} />)
    expect(screen.getByText("Generado · Frontend Vue")).toBeTruthy()
    expect(screen.getByText("Subido")).toBeTruthy()
  })
})

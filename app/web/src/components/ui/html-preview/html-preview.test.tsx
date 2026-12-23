import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { HtmlPreview } from "./html-preview"

afterEach(cleanup)

describe("HtmlPreview", () => {
  it("aísla el HTML: sandbox vacío (sin scripts ni mismo origen) y srcdoc", () => {
    render(<HtmlPreview title="Vista previa" html='<p>Hola</p><script>alert(1)</script>' />)
    const frame = screen.getByTitle("Vista previa")
    expect(frame.tagName).toBe("IFRAME")
    expect(frame.getAttribute("sandbox")).toBe("")
    expect(frame.getAttribute("srcdoc")).toContain("<p>Hola</p>")
    expect(frame.getAttribute("src")).toBeNull()
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer")
  })
})

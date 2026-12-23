import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { KillSwitchBanner } from "./kill-switch-banner"

afterEach(cleanup)

describe("KillSwitchBanner", () => {
  // 02:30 UTC: en Madrid ya es día 11; en Cuba todavía es día 10.
  it("muestra el día y la hora de Cuba, no los de Madrid", () => {
    render(<KillSwitchBanner active since="2026-12-11T02:30:00.000Z" />)
    expect(screen.getByRole("status").textContent).toContain("desde el 10 dic 2026, 21:30 (hora de Cuba)")
  })

  it("sin parada activa no se pinta", () => {
    render(<KillSwitchBanner active={false} />)
    expect(screen.queryByRole("status")).toBeNull()
  })
})

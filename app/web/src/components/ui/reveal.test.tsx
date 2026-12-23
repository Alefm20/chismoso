import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const reducedMotion = vi.hoisted(() => ({ value: false }))

vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>()
  return { ...actual, useReducedMotion: () => reducedMotion.value }
})

import { Reveal, RevealGroup } from "./reveal"

afterEach(() => {
  cleanup()
  reducedMotion.value = false
})

describe("Reveal", () => {
  it("renders a div by default, as before", () => {
    render(<Reveal className="x">hola</Reveal>)
    const el = screen.getByText("hola")
    expect(el.tagName).toBe("DIV")
    expect(el.className).toContain("x")
  })

  it("renders a valid table row with as='tr'", () => {
    const { container } = render(
      <table>
        <tbody>
          <Reveal as="tr">
            <td>celda</td>
          </Reveal>
        </tbody>
      </table>
    )
    const row = container.querySelector("tbody > tr")
    expect(row).not.toBeNull()
    expect(container.querySelector("tbody > div")).toBeNull()
  })

  it("renders a list item with as='li'", () => {
    const { container } = render(
      <ul>
        <Reveal as="li">item</Reveal>
      </ul>
    )
    expect(container.querySelector("ul > li")?.textContent).toBe("item")
  })

  it("does not move or blur with prefers-reduced-motion", () => {
    reducedMotion.value = true
    render(<Reveal>calmo</Reveal>)
    const style = screen.getByText("calmo").getAttribute("style") ?? ""
    expect(style).not.toContain("blur")
    expect(style).not.toContain("translate")
  })
})

describe("RevealGroup", () => {
  it("wraps each direct child in its own Reveal, in order", () => {
    const { container } = render(
      <RevealGroup className="g">
        <p>uno</p>
        <p>dos</p>
        {null}
        <p>tres</p>
      </RevealGroup>
    )
    const group = container.firstElementChild!
    expect(group.className).toBe("g")
    expect(group.children).toHaveLength(3)
    expect(Array.from(group.children).map((c) => c.textContent)).toEqual(["uno", "dos", "tres"])
    // the wrappers start hidden: they animate in
    expect(group.children[0].getAttribute("style")).toContain("opacity: 0")
  })

  it("does not double-wrap a child that already is a Reveal", () => {
    const { container } = render(
      <RevealGroup>
        <Reveal className="own">propio</Reveal>
      </RevealGroup>
    )
    const group = container.firstElementChild!
    expect(group.children).toHaveLength(1)
    expect(group.children[0].className).toBe("own")
  })

  it("keeps tables valid with as='tbody' and itemAs='tr'", () => {
    const { container } = render(
      <table>
        <RevealGroup as="tbody" itemAs="tr">
          <td>a</td>
          <td>b</td>
        </RevealGroup>
      </table>
    )
    expect(container.querySelectorAll("tbody > tr")).toHaveLength(2)
  })
})

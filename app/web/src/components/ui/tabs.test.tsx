import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs"

afterEach(cleanup)

function Fixture({ reveal }: { reveal?: boolean }) {
  return (
    <Tabs defaultValue="a">
      <TabsList>
        <TabsTrigger value="a">A</TabsTrigger>
        <TabsTrigger value="b">B</TabsTrigger>
      </TabsList>
      <TabsContent value="a" className="space-y-4" reveal={reveal}>
        <p>contenido a</p>
      </TabsContent>
      <TabsContent value="b" reveal={reveal}>
        <p>contenido b</p>
        <p>más b</p>
      </TabsContent>
    </Tabs>
  )
}

describe("TabsContent reveal", () => {
  it("wraps each child in an entering Reveal and keeps className on the group", () => {
    render(<Fixture />)
    const wrapper = screen.getByText("contenido a").parentElement!
    expect(wrapper.getAttribute("style")).toContain("opacity: 0")
    expect(wrapper.parentElement!.className).toBe("space-y-4")
  })

  it("replays the entrance when switching tabs", () => {
    render(<Fixture />)
    fireEvent.click(screen.getByRole("tab", { name: "B" }))
    const first = screen.getByText("contenido b").parentElement!
    const second = screen.getByText("más b").parentElement!
    expect(first.getAttribute("style")).toContain("opacity: 0")
    expect(second.getAttribute("style")).toContain("opacity: 0")
    expect(first.parentElement).toBe(second.parentElement)
  })

  it("renders children directly with reveal={false}", () => {
    render(<Fixture reveal={false} />)
    const panel = screen.getByText("contenido a").parentElement!
    expect(panel.getAttribute("data-slot")).toBe("tabs-content")
    expect(panel.className).toContain("space-y-4")
  })
})

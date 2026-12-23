import { Activity } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { claimBrowser, isBrowserOf, reloadPage, useBrowserPerson, useFreshPage } from "./browser-person"

// Next guarda oculta la pantalla de la que se sale (Activity): sus efectos se paran, pero
// lo que tenía sigue en memoria y vuelve al pulsar «atrás».
const reload = vi.spyOn(reloadPage, "now").mockImplementation(() => {})

function App({ userId }: { userId: string }) {
  useBrowserPerson(userId)
  return <p>lo de {userId}</p>
}
function Login() {
  useFreshPage()
  return null
}
const screens = (at: "app" | "login") => (
  <>
    <Activity mode={at === "app" ? "visible" : "hidden"}>
      <App userId="ana" />
    </Activity>
    {at === "login" && <Login />}
  </>
)

beforeEach(() => void reload.mockClear())
afterEach(() => {
  cleanup()
  localStorage.clear()
})

it("abrir /login directamente no recarga", () => {
  render(<Login />)
  expect(reload).not.toHaveBeenCalled()
})

it("llegar a /login sin carga completa recarga: no queda en memoria la pantalla de nadie", () => {
  const view = render(screens("app"))
  expect(reload).not.toHaveBeenCalled()
  view.rerender(screens("login"))
  expect(reload).toHaveBeenCalledTimes(1)
})

it("al volver a una pantalla guardada de otra persona se recarga, y el navegador sigue siendo de quien entró", () => {
  const view = render(screens("app"))
  view.rerender(screens("login"))
  claimBrowser("luis")
  reload.mockClear()
  view.rerender(screens("app"))
  expect(reload).toHaveBeenCalledTimes(1)
  expect(isBrowserOf("luis")).toBe(true)
})

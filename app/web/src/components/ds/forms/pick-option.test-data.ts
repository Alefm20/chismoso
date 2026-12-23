import { act, fireEvent, screen } from "@testing-library/react"

/** Abre un desplegable y elige una opción. Base UI ignora los clics que llegan justo al abrir. */
export async function pickOption(select: string | RegExp, option: string | RegExp) {
  fireEvent.click(await screen.findByRole("combobox", { name: select }))
  const item = await screen.findByRole("option", { name: option })
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)))
  await act(async () => {
    for (const event of ["pointerDown", "mouseDown", "pointerUp", "mouseUp", "click"] as const) fireEvent[event](item)
  })
}

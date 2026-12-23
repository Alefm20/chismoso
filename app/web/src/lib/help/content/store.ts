import type { ScreenHelp } from "../help-types"

// app/(app)/settings/tiodomin/page.tsx · en preparación
export const storeHelp: ScreenHelp = {
  title: "Conexión TioDomin",
  summary: "La lectura diaria de los productos y precios de TioDomin. Solo lee: nunca escribe allí.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Ver el estado de la conexión", detail: "Cuándo fue la última lectura y si hubo fallos." },
        { label: "Unir los productos de TioDomin con tu catálogo", detail: "A mano, para los que no se reconozcan solos." },
      ],
    },
  ],
  related: [
    { label: "Productos", href: "/products" },
    { label: "Configuración", href: "/settings" },
  ],
}

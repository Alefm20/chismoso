import type { ScreenHelp } from "../help-types"

// app/(app)/rates/page.tsx · en preparación
export const ratesHelp: ScreenHelp = {
  title: "Tasas",
  summary: "Las tasas de cambio con las que se comparan los precios en distintas monedas.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Consultar las tasas y su historial", detail: "Cada serie con su fecha y su origen." },
        { label: "Registrar una tasa nueva", detail: "Para los días en que haga falta anotarla a mano." },
        { label: "Convertir un importe de una moneda a otra", detail: "Con la tasa de la fecha que elijas." },
      ],
    },
  ],
  related: [
    { label: "Estudio de mercado", href: "/market" },
    { label: "Ofertas", href: "/offers" },
  ],
}

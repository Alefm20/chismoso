import type { ScreenHelp } from "../help-types"

// app/(app)/offers/page.tsx · en preparación
export const offersHelp: ScreenHelp = {
  title: "Ofertas",
  summary: "Lo que publica cada competencia, con su precio actual y su historial.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Buscar ofertas por producto o competencia", detail: "Con su precio, su moneda y la fecha en que se vio." },
        { label: "Ver el historial de precios de una oferta", detail: "Cada precio que se ha visto, sin borrar los anteriores." },
        { label: "Anotar una oferta vista fuera de la web", detail: "Queda como propuesta hasta que la confirmes." },
      ],
    },
  ],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Emparejar", href: "/matching" },
  ],
}

import type { ScreenHelp } from "../help-types"

// app/(app)/matching/page.tsx · en preparación
export const matchingHelp: ScreenHelp = {
  title: "Emparejar",
  summary: "Une cada oferta de la competencia con tu producto equivalente para poder comparar precios.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Revisar las ofertas sin emparejar", detail: "Una cola con lo que falta por unir." },
        { label: "Aceptar o corregir las sugerencias", detail: "El sistema propone el producto parecido y tú decides." },
      ],
    },
  ],
  related: [
    { label: "Ofertas", href: "/offers" },
    { label: "Productos", href: "/products" },
  ],
}

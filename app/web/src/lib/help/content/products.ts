import type { ScreenHelp } from "../help-types"

// app/(app)/products/page.tsx · en preparación
export const productsHelp: ScreenHelp = {
  title: "Productos",
  summary: "Tu catálogo: los productos que vendes y con los que se compara el mercado.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Crear y editar productos y categorías", detail: "Con las medidas que permiten comparar cada tipo de producto." },
        { label: "Importar el catálogo desde Excel", detail: "Repetir la importación no duplica productos." },
        { label: "Ver cada producto frente al mercado", detail: "Su precio y el de las ofertas emparejadas." },
      ],
    },
  ],
  related: [
    { label: "Emparejar", href: "/matching" },
    { label: "Conexión TioDomin", href: "/settings/tiodomin" },
  ],
}

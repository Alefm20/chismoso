import type { ScreenHelp } from "../help-types"

// app/(app)/collection/page.tsx · en preparación
export const collectionHelp: ScreenHelp = {
  title: "Recogida de precios",
  summary: "La lectura diaria de los sitios de la competencia.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Ver qué sitios se leen y cuándo", detail: "Con el resultado de cada lectura." },
        { label: "Lanzar una lectura cuando la necesites", detail: "Sin esperar a la del día siguiente." },
        { label: "Aprobar cómo se lee cada sitio", detail: "Solo se lee a diario lo que una persona ha aprobado." },
      ],
    },
  ],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Ofertas", href: "/offers" },
  ],
}

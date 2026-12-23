import type { ScreenHelp } from "../help-types"

// app/(app)/market/page.tsx · en preparación
export const studyHelp: ScreenHelp = {
  title: "Estudio de mercado",
  summary: "Qué se ofrece en el mercado, a qué precio y cómo va cambiando.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Ver qué productos ofrece más la competencia", detail: "Mide lo que se ofrece, no lo que se vende." },
        { label: "Seguir la tendencia de los precios", detail: "Cómo suben o bajan con el tiempo." },
        { label: "Comparar tus productos con el mercado", detail: "Tu precio frente al de productos equivalentes." },
      ],
    },
  ],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Ofertas", href: "/offers" },
  ],
}

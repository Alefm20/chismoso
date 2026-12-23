import type { ScreenHelp } from "../help-types"

// app/(app)/competitors/page.tsx · en preparación
export const competitorsHelp: ScreenHelp = {
  title: "Competencias",
  summary: "Las tiendas cuyos precios sigues: sus productos, sus precios y sus canales.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Agregar una competencia escribiendo su web", detail: "El asistente prepara la lectura del sitio y tú la apruebas." },
        { label: "Abrir la ficha de cada competencia", detail: "Sus ofertas, sus precios y desde dónde se leen." },
        { label: "Ver si su lectura diaria va bien", detail: "Cuándo fue la última y si hubo fallos." },
      ],
    },
  ],
  related: [
    { label: "Ofertas", href: "/offers" },
    { label: "Recogida de precios", href: "/collection" },
  ],
}

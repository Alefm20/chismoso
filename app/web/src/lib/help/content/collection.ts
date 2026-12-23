import type { ScreenHelp } from "../help-types"

// app/(app)/collection · collection/[channelId] · components/app/collection
export const collectionHelp: ScreenHelp = {
  title: "Recogida de precios",
  summary: "Las webs que se leen solas cada día, cómo fue la última lectura y cuándo toca la próxima.",
  sections: [
    {
      title: "Canales",
      description: "Un canal es una web de la que se leen precios. Las horas son de Cuba.",
      actions: [
        { label: "Agregar competencia con su web", detail: "Escribe su nombre y su web. Se comprueba que se puede leer y el asistente prepara una muestra. No se guarda ningún precio hasta que alguien la aprueba." },
        { label: "Se lee bien", detail: "La última lectura encontró los productos esperados." },
        { label: "Se lee con fallos", detail: "Se leen los productos, pero a bastantes les falta el precio." },
        { label: "No se puede leer", detail: "No salió ningún producto, o muchos menos de lo habitual. Sus ofertas guardadas no se dan por agotadas." },
      ],
    },
    {
      title: "La ficha de un canal",
      actions: [
        { label: "Leer ahora", detail: "Pide una lectura sin esperar a la del día. Empieza en un minuto, más o menos." },
        { label: "Pausar y reanudar", detail: "En pausa no se lee. Lo que ya se guardó se conserva." },
        { label: "Cambiar la hora", detail: "A qué hora se lee cada día, o que no se lea sola." },
        { label: "Lecturas", detail: "Pulsa una para ver qué encontró, qué falló y qué puedes hacer." },
        { label: "Cómo se lee", detail: "Qué datos se leen, de qué páginas y con qué límites. Aquí se ve la muestra, se aprueba y se vuelve a una versión anterior. Solo se lee lo que una persona ha aprobado." },
      ],
    },
  ],
  tips: ["Si una web bloquea la lectura, no se insiste hasta el día siguiente.", "Una oferta se da por no disponible cuando falta en tres lecturas completas de días distintos."],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Ofertas", href: "/offers" },
  ],
}

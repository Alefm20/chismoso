import type { ScreenHelp } from "../help-types"

// app/(app)/competitors · competitors/[id] · components/app/market
export const competitorsHelp: ScreenHelp = {
  title: "Competencias",
  summary: "Quién ofrece lo mismo que tú: dónde, a cuánto y en qué condiciones.",
  sections: [
    {
      title: "La lista",
      actions: [
        { label: "Nueva competencia", detail: "Solo hace falta el nombre. Lo demás (web, provincia, marcas, pago, entrega, garantía) se puede añadir después." },
        { label: "Agregar con su web", detail: "Escribe su nombre y su web. El asistente aprende a leerla y prepara una muestra. No se guarda ningún precio hasta que alguien la aprueba. Los pasos, uno a uno, están en la ayuda de Recogida de precios." },
        { label: "Lectura de su web", detail: "Si sus precios se leen solos y cómo va: se lee bien, con fallos o no se puede leer. «No se lee sola» quiere decir que sus ofertas se anotan a mano." },
        { label: "Ver: Archivadas", detail: "Las que se quitaron de la lista. Abre una para recuperarla: conserva sus ofertas y sus precios." },
      ],
    },
    {
      title: "La ficha",
      actions: [
        { label: "Ofertas", detail: "Lo que ofrece, con su precio y su fecha. Pulsa una para ver cómo cambió su precio." },
        { label: "Lectura de su web", detail: "La muestra de productos con los fallos de cada campo, el botón para aprobarla y las versiones anteriores. No se puede aprobar si falta el precio, la moneda o el enlace en más del 10 % de los productos. Si aún no se lee ninguna, «Leer su web cada día» la prepara." },
        { label: "Ver contactos", detail: "En la pestaña «Datos». Los nombres, teléfonos y correos se guardan cifrados. Solo los ve quien tiene ese permiso, y cada consulta queda anotada en Auditoría." },
        { label: "Archivar", detail: "La quita de la lista sin borrar sus ofertas ni sus precios. Se recupera desde su ficha." },
        { label: "Cambios", detail: "Los 50 últimos: qué cambió y cuándo, pero no quién. La persona está en Auditoría." },
      ],
    },
  ],
  tips: [
    "Un teléfono escrito en el nombre, el pago o la garantía se guarda como «[teléfono]». Ponlo en «Contactos».",
    "Los enlaces abren la web de la tienda en otra pestaña, sin decirle desde dónde llegas.",
  ],
  related: [
    { label: "Ofertas", href: "/offers" },
    { label: "Recogida de precios", href: "/collection" },
  ],
}

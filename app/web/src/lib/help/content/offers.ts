import type { ScreenHelp } from "../help-types"

// app/(app)/offers · components/app/market · pestaña «Mercado» de products/[id]
export const offersHelp: ScreenHelp = {
  title: "Ofertas",
  summary: "Lo que piden los demás, con su precio, su fecha y su equivalente en USD. Son precios ofrecidos: no dicen a cuánto ni cuánto se vende.",
  sections: [
    {
      title: "Leer una oferta",
      actions: [
        { label: "En USD", detail: "El precio pasado a USD con la tasa de mercado de su día, que sale debajo. «Sin tasa» es que ese día no había: elige una en Tasas y pon otra vez el precio." },
        { label: "Confianza", detail: "Confirmado: sale de una fuente oficial. Rumor: se ha visto, sin comprobar. Dudoso: no tiene precio, o se aleja mucho de los demás." },
        { label: "Abrir una oferta", detail: "Pulsa una fila para ver su historial de precios, con la tasa que se usó cada vez." },
        { label: "Marca y modelo", detail: "Con qué producto se ha relacionado. Solo las confirmadas cuentan al comparar." },
      ],
    },
    {
      title: "Anotar y corregir",
      actions: [
        { label: "Nueva oferta", detail: "Para lo que ves fuera de la web: una tienda, un grupo, una llamada. Di dónde lo viste y qué día." },
        { label: "Poner otro precio", detail: "Añade un precio al historial. Con una fecha anterior a la última vez que se vio, el precio vigente no cambia, y la pantalla te lo dice." },
        { label: "Editar", detail: "La confianza, la nota y si sigue disponible." },
      ],
    },
    {
      title: "Comparar un producto",
      description: "En la ficha de un producto, pestaña «Mercado».",
      actions: [
        { label: "Mínimo, mediana y máximo", detail: "Cada vendedor cuenta una vez, con su último precio. La mediana es el precio del medio: la mitad pide menos y la mitad pide más." },
        { label: "Las que quedan fuera", detail: "Las dudosas, las agotadas, las que no tienen precio o tasa y las solicitudes de compra. Se dice cuántas son; las antiguas sí cuentan, mira su fecha." },
      ],
    },
  ],
  tips: [
    "«1.234» se puede leer de dos maneras y no se acepta: escribe 1234 si son miles.",
    "Un teléfono escrito en el título o en la nota se guarda como «[teléfono]». Ponlo en «Teléfono de quien vende», que va cifrado.",
    "La gráfica se recorre con las flechas del teclado, y debajo están los mismos datos en una tabla.",
  ],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Tasas", href: "/rates" },
  ],
}

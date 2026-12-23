import type { ScreenHelp } from "../help-types"

// app/(app)/offers · offers/import · components/app/market · pestaña «Mercado» de products/[id]
export const offersHelp: ScreenHelp = {
  title: "Ofertas",
  summary: "Lo que piden los demás, con su precio, su fecha y su equivalente en USD. Son precios ofrecidos: no dicen a cuánto ni cuánto se vende.",
  sections: [
    {
      title: "Leer una oferta",
      actions: [
        { label: "En USD", detail: "El precio pasado a USD con la tasa de mercado de su día, que sale debajo. «Sin tasa» es que ese día no había: elige una en Tasas y pon otra vez el precio." },
        { label: "Confianza", detail: "Confirmado: se leyó en la web de la propia tienda. Rumor: se ha visto, sin comprobar. Dudoso: no tiene precio, o se aleja mucho de otros tres o más de lo mismo. Se puede cambiar en «Editar»; las dudosas no cuentan al comparar." },
        { label: "Abrir una oferta", detail: "Pulsa una fila para ver su historial de precios, con la tasa que se usó cada vez." },
        { label: "Marca y modelo", detail: "Con qué producto se ha relacionado. Solo las confirmadas cuentan al comparar. Con «Emparejar», dentro de la oferta, eliges o cambias la suya." },
      ],
    },
    {
      title: "Encontrar ofertas",
      actions: [
        { label: "Cambió de precio", detail: "Las que subieron o bajaron en los últimos 7 o 30 días. No salen las que solo se volvieron a ver con el mismo precio." },
        { label: "Ver: Archivadas", detail: "Las que alguien quitó de la lista. Abre una para recuperarla." },
        { label: "Más filtros", detail: "Entre qué días se vieron por última vez." },
        { label: "Compartir una lista", detail: "Los filtros quedan en la dirección de la página: cópiala. Lo que escribes en el buscador y las fechas no van en ella." },
      ],
    },
    {
      title: "Anotar y corregir",
      actions: [
        { label: "Nueva oferta", detail: "Para lo que ves fuera de la web: una tienda, un grupo, una llamada. Di dónde lo viste y qué día." },
        { label: "Poner otro precio", detail: "Añade un precio al historial. Con una fecha anterior a la última vez que se vio, el precio vigente no cambia, y la pantalla te lo dice." },
        { label: "Editar", detail: "La confianza, la nota y si sigue disponible." },
        { label: "Archivar", detail: "La quita de la lista y deja de contar al comparar, aunque se vuelva a leer o venga en un Excel. No se borra: conserva su historial y se recupera desde su ficha. Si solo se agotó, usa «Editar»." },
      ],
    },
    {
      title: "Importar precios",
      description: "Sube un Excel .xlsx de precios de la competencia (Fecha, Producto, Vendedor y Precio) o de ofertas de Revolico. Hasta 5 MB y 5000 filas.",
      actions: [
        { label: "Ver antes de guardar", detail: "Verás qué filas entran, cuáles ya estaban y cuáles fallan, con su motivo. No se guarda nada hasta que lo confirmas." },
        { label: "Subirlo otra vez", detail: "Lo que ya estaba no se repite. Corrige las filas con errores en el Excel y vuelve a subirlo." },
        { label: "Precios sin moneda", detail: "Si el archivo no la dice, elígela y se vuelve a leer." },
        { label: "Tiendas sin registrar", detail: "Puedes crearlas como competencias al importar. Los particulares nunca se crean." },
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
    { label: "Emparejar", href: "/matching" },
    { label: "Competencias", href: "/competitors" },
    { label: "Tasas", href: "/rates" },
  ],
}

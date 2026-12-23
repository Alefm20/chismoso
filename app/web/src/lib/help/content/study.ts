import type { ScreenHelp } from "../help-types"

// app/(app)/market/page.tsx · components/app/study
export const studyHelp: ScreenHelp = {
  title: "Estudio de mercado",
  summary: "Qué se oferta más, quién lo oferta y hacia dónde va el precio. Todo sale de anuncios: mide lo ofertado, no lo que compra la gente.",
  sections: [
    {
      title: "Leer las cifras",
      actions: [
        { label: "Ofertado", detail: "Debajo de cada gráfico se dice cuántas ofertas lo forman, cuándo se vieron y qué día se calculó." },
        { label: "Mediana", detail: "El precio del medio: la mitad de las ofertas pide menos y la otra mitad, más. Un precio disparatado no la mueve." },
        { label: "Datos insuficientes", detail: "Con menos de 3 ofertas no se da ninguna cifra ni se dibuja nada." },
        { label: "Las que quedan fuera", detail: "Las dudosas, las agotadas, las que no tienen precio o tasa y las solicitudes de compra. Se dice cuántas son." },
      ],
    },
    {
      title: "Qué hay en cada pestaña",
      actions: [
        { label: "Lo más ofertado", detail: "Los productos y las categorías con más anuncios. Pulsa un producto de la tabla para compararlo con nuestro precio." },
        { label: "Tendencias", detail: "Cómo cambia la mediana de cada producto en los últimos 7 o 30 días. Solo salen los productos con ofertas emparejadas y confirmadas." },
        { label: "Quién oferta", detail: "Qué parte de los anuncios es de cada competencia." },
        { label: "Nuestro precio", detail: "Dónde queda el precio de nuestra tienda entre los que piden los demás por la misma marca y modelo. Hace falta permiso para ver la tienda y que tu producto tenga esa marca y modelo y esté unido a TioDomin." },
        { label: "Informes", detail: "Los estudios guardados, con sus cifras y sus fuentes. Los prepara el asistente y se guardan cuando los confirmas." },
      ],
    },
  ],
  tips: [
    "La gráfica de tendencias se recorre con las flechas del teclado, y debajo están los mismos datos en una tabla.",
    "Los filtros quedan en la dirección de la página: cópiala para enseñar lo mismo a otra persona.",
  ],
  related: [
    { label: "Competencias", href: "/competitors" },
    { label: "Ofertas", href: "/offers" },
    { label: "Emparejar", href: "/matching" },
  ],
}

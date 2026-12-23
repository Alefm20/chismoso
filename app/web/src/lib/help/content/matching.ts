import type { ScreenHelp } from "../help-types"

// app/(app)/matching · offers/import · components/app/matching
export const matchingHelp: ScreenHelp = {
  title: "Emparejar",
  summary: "Une cada oferta de la competencia con tu marca y modelo equivalente para poder comparar precios.",
  sections: [
    {
      title: "Revisar la cola",
      description: "Sale una oferta cada vez, primero las de sugerencia más segura. Nada se empareja hasta que lo confirmas.",
      actions: [
        { label: "Es este", detail: "Confirma esa marca y modelo. Desde ese momento la oferta cuenta al comparar precios." },
        { label: "No es este", detail: "Descarta esa sugerencia y no se vuelve a proponer para esa oferta. Siempre puedes elegirla a mano." },
        { label: "Saltar", detail: "Deja la oferta para otro momento, sin decidir nada." },
        { label: "Mostrar: sin sugerencias", detail: "Las ofertas a las que no se encontró nada parecido. Hay que elegir su producto a mano." },
        { label: "Elegir a mano", detail: "Busca entre todas las marcas y modelos cuando ninguna sugerencia sirve." },
      ],
    },
    {
      title: "Por qué se sugiere",
      actions: [
        { label: "Parecido", detail: "Cuánto coinciden la marca, el modelo y la medida. Es una ayuda, no una garantía." },
        { label: "Comprueba antes", detail: "Lo que la oferta no dice o puede llevar a error, como un precio por varias unidades." },
        { label: "Buscar sugerencias", detail: "Vuelve a mirar todas las ofertas sin producto. Úsalo después de crear o cambiar marcas y modelos." },
      ],
    },
    {
      title: "Importar precios",
      actions: [
        { label: "Ver antes de guardar", detail: "Sube un .xlsx y verás qué filas entran, cuáles ya estaban y cuáles fallan, con su motivo." },
        { label: "Precios sin moneda", detail: "Si el archivo no la dice, elígela y se vuelve a leer." },
        { label: "Tiendas sin registrar", detail: "Puedes crearlas como competencias al importar. Los particulares nunca se crean." },
      ],
    },
  ],
  tips: [
    "Con el teclado: 1 a 9 lleva a una sugerencia, Intro la confirma, S salta y A vuelve. Los atajos se pueden quitar.",
    "Si te equivocas, pulsa «Abrir esa oferta» justo después de confirmar y cambia su marca y modelo.",
    "Algo nuevo y algo usado, reparado o recargado no son equivalentes: Chismoso no deja unirlos.",
  ],
  related: [
    { label: "Ofertas", href: "/offers" },
    { label: "Productos", href: "/products" },
  ],
}

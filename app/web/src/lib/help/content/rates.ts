import type { ScreenHelp } from "../help-types"

// app/(app)/rates · rates/usage · components/app/rates
export const ratesHelp: ScreenHelp = {
  title: "Tasas",
  summary: "Cuántos CUP vale cada moneda cada día. Con ellas, Chismoso pasa los precios a USD para compararlos.",
  sections: [
    {
      title: "La tasa que se aplica",
      actions: [
        { label: "Elegir qué tasa se usa", detail: "Una serie (de dónde sale la tasa) para Importación, otra para Ventas y otra para Mercado. Sin serie elegida, esos precios no se pueden pasar a USD." },
        { label: "Fecha de la tasa", detail: "Cada precio usa la tasa de su día. Si ese día no hay, la última anterior." },
        { label: "Antigua", detail: "Han pasado más de 3 días desde esa tasa. Se sigue usando: carga una nueva si ya no vale. Quien puede registrar tasas recibe un aviso y lo ve en el Resumen." },
        { label: "Probar", detail: "En «Qué tasa se usa», escribe un importe y mira cuánto sale y con qué tasa. No guarda nada." },
      ],
    },
    {
      title: "Cargar tasas",
      description: "Las tasas son comunes a todas las empresas: solo las carga la empresa principal, con permiso para registrar tasas. Las demás eligen cuál usan.",
      actions: [
        { label: "Nueva tasa", detail: "Una por serie, moneda y día. Elige la serie, la moneda y la fecha, y escribe cuántos CUP vale 1 unidad: 1 USD = 420 CUP. El cambio al revés lo calcula Chismoso." },
        { label: "Corregir", detail: "Cambia una tasa mal escrita. Queda anotado en Auditoría." },
        { label: "Importar", detail: "Sube un .csv o un .xlsx con las columnas fecha, desde, hasta y tasa. Verás qué pasará con cada fila antes de guardar. Las que ya existen no se cambian." },
      ],
    },
  ],
  tips: [
    "En un CSV separado por comas, los decimales van con punto: 420.5.",
    "En Excel, las celdas combinadas solo valen en la primera fila: rellena todas las celdas. Se lee la primera hoja.",
    "Las fechas de un CSV se escriben año-mes-día: 2026-12-23.",
    "«1.234» se puede leer de dos maneras y no se acepta: escribe 1234 si son miles, o 1.2340 si son decimales.",
  ],
  related: [
    { label: "Estudio de mercado", href: "/market" },
    { label: "Ofertas", href: "/offers" },
  ],
}

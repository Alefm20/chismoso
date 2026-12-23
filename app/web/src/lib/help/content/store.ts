import type { ScreenHelp } from "../help-types"

// app/(app)/settings/tiodomin/page.tsx · components/app/store
export const storeHelp: ScreenHelp = {
  title: "Conexión TioDomin",
  summary: "La lectura diaria de tus productos, precios y existencias de TioDomin. Solo lee: nunca escribe allí.",
  sections: [
    {
      title: "Conexión",
      actions: [
        { label: "Leer ahora", detail: "Pide una lectura sin esperar a la del día, que se hace desde las 6:00, hora de Cuba. Empieza en un minuto, más o menos. Hace falta permiso para configurar la tienda, igual que para unir y separar." },
        { label: "Hay historial desde", detail: "El primer día que se leyó la tienda. De antes no hay datos." },
        { label: "Si faltan las credenciales", detail: "Se leen los productos y sus precios, pero no las existencias ni los vendidos. Se ponen en el servidor, nunca en esta pantalla." },
      ],
    },
    {
      title: "Productos",
      actions: [
        { label: "Unir", detail: "Di cuál de tus productos es cada uno de TioDomin. Los que tienen el mismo SKU se unen solos, salvo que ese SKU esté repetido." },
        { label: "Separar", detail: "Deshace la unión. La lectura diaria no lo volverá a unir sola." },
        { label: "Filtrar por existencias", detail: "«Sin confirmar» son las que la tienda no dice o las que no son seguras. No se cuentan como agotadas." },
        { label: "Ver la evolución", detail: "Pulsa una fila. También está en la ficha de tu producto, en «En TioDomin»." },
      ],
    },
  ],
  tips: ["«Sin confirmar» quiere decir que la última lectura no llegó a ese producto: no significa que se haya retirado.", "Los vendidos de un día salen de restar los totales de dos lecturas seguidas: si falta un día, no se pueden saber."],
  related: [
    { label: "Productos", href: "/products" },
    { label: "Configuración", href: "/settings" },
  ],
}

import type { ScreenHelp } from "../help-types"

// app/(app)/products · products/[id] · products/categories · products/import · components/app/products
export const productsHelp: ScreenHelp = {
  title: "Productos",
  summary: "Lo que vendes, con su marca y modelo para poder compararlo con el mercado.",
  sections: [
    {
      title: "Productos",
      actions: [
        { label: "Nuevo producto", detail: "Escribe su SKU (el código con el que lo identificas), su nombre y sus existencias. La marca y modelo se puede elegir después." },
        { label: "Abrir la ficha", detail: "Pulsa una fila para ver el producto, editarlo o archivarlo. En «Mercado» se compara con lo que piden los demás y en «En TioDomin» está su evolución en la tienda, si tu rol lo permite." },
        { label: "De TioDomin", detail: "Los artículos de tu tienda se registran solos con cada lectura. Su nombre sigue al de la tienda hasta que lo cambies tú. Si dejan de verse allí no se archivan: se marcan." },
        { label: "Existencias de los de TioDomin", detail: "Son las de la última lectura: una cantidad, «Hay», «No hay» o «Sin confirmar». Lo que escribas a mano se guarda aparte y sale en la ficha." },
        { label: "Archivar", detail: "Lo quita de la lista sin borrarlo, y la lectura de TioDomin no lo vuelve a crear. Para recuperarlo, crea un producto con el mismo SKU: Chismoso te ofrecerá abrir el archivado, y en su ficha está el botón." },
        { label: "Filtrar por tipo o categoría", detail: "Salen de la marca y modelo: los productos que no la tienen no aparecen al filtrar." },
      ],
    },
    {
      title: "Marcas y modelos",
      description: "Son comunes a todas las empresas: cualquiera que edite productos puede crearlas, pero solo las cambia o archiva quien administra el catálogo.",
      actions: [
        { label: "Nuevo modelo", detail: "Elige el tipo de producto y la categoría, y rellena sus datos: la potencia de un panel, las páginas de un tóner…" },
        { label: "Medida para comparar", detail: "El dato con el que se comparan precios de productos distintos: los vatios de un panel, los kWh de una batería, los metros o las páginas. Si falta, lo dice y no hay precio por medida." },
        { label: "Categorías", detail: "Ordenan las marcas y modelos. Una categoría puede tener otras dentro." },
      ],
    },
    {
      title: "Importar Excel",
      actions: [
        { label: "Ver antes de guardar", detail: "Sube un .xlsx con las columnas Nombre y SKU o Stock. Verás qué pasará con cada fila y por qué." },
        { label: "Productos que ya están", detail: "Se omiten: su nombre y sus existencias no cambian. Puedes subir el mismo archivo dos veces sin repetir productos." },
        { label: "Unir a la marca y modelo reconocidos", detail: "Si el nombre coincide con una marca y modelo del catálogo, se unen al importar. La casilla viene marcada: quítala si no quieres." },
      ],
    },
  ],
  tips: [
    "Si tus SKU empiezan por cero, escríbelos como texto en el Excel para que no se pierdan.",
    "«1.234» se puede leer de dos maneras y no se acepta: escribe 1234 si son miles, o 1.2340 si son decimales.",
    "La vista previa de una importación dura 30 minutos.",
  ],
  related: [
    { label: "Emparejar", href: "/matching" },
    { label: "Conexión TioDomin", href: "/settings/tiodomin" },
  ],
}

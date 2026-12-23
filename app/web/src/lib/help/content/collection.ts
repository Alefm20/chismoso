import type { ScreenHelp } from "../help-types"

// app/(app)/collection · collection/[channelId] · components/app/collection
export const collectionHelp: ScreenHelp = {
  title: "Recogida de precios",
  summary: "Las webs que se leen solas cada día, cómo fue la última lectura y cuándo toca la próxima.",
  sections: [
    {
      title: "Agregar una web, paso a paso",
      description: "Hace falta permiso para gestionar canales y competencias. Si tu rol no lo tiene, los botones no salen: pídeselo a quien administra los usuarios. Para que el asistente prepare la muestra, tu rol tiene que poder usarlo.",
      actions: [
        { label: "1. Empieza el alta", detail: "Pulsa «Agregar competencia con su web». Si la competencia ya existe, ábrela en Competencias y, en la pestaña «Lectura de su web», pulsa «Leer su web cada día»." },
        { label: "2. Rellena los datos", detail: "Pon su nombre y su web, mejor la página donde salen los productos con precio. Puedes decir qué te interesa y elegir la hora. Al salir del campo «Web» se comprueba si se puede leer. Si la web no lo permite, el camino acaba aquí: anota sus precios a mano en Ofertas." },
        { label: "3. Espera la muestra", detail: "Al pulsar «Agregar» se abre su ficha, por «Cómo se lee». El asistente estudia la web, escribe la receta (qué datos leer y de qué páginas) y la prueba. Puedes seguir con otra cosa: la muestra aparece ahí sola. Si el asistente estaba ocupado y no empezó, espera a que termine y pulsa «Pedir al asistente que la prepare»." },
        { label: "4. Mira la muestra", detail: "Son hasta 20 productos leídos de verdad. Abre tres o cuatro con «Ver en la web» y compara nombre, precio y moneda. Los fallos salen arriba; los que dicen «Impide aprobar» hay que arreglarlos." },
        { label: "5. Si algo está mal", detail: "Si un fallo impide aprobar, sale el botón «Pedir al asistente que la corrija». Si no sale, pero un precio no coincide con el de la web, no la apruebes: díselo al asistente en el chat, con el nombre de la web y qué dato está mal. «Probar otra vez» repite la prueba sin cambiar la receta; suele tardar menos de dos minutos." },
        { label: "6. Apruébala", detail: "Pulsa «Aprobar» y confirma la hora. Hasta ese momento no se guarda ningún precio. Si no ves el botón, tu rol no puede: pídeselo a alguien con el rol Dueño o con el permiso «Aprobar y activar estrategias»." },
        { label: "7. Lee por primera vez", detail: "Si la hora elegida ya pasó hoy, empieza sola en un minuto, más o menos; si no, espera o pulsa «Leer ahora» en la ficha del canal, dentro de Recogida de precios. En «Lecturas» verás cuántos productos salieron, y sus precios estarán en Ofertas." },
        { label: "8. Une los productos", detail: "En Emparejar, confirma a qué marca y modelo corresponde cada oferta. Sin eso, sus precios no cuentan al comparar." },
      ],
    },
    {
      title: "Canales",
      description: "Un canal es una web de la que se leen precios. Las horas son de Cuba.",
      actions: [
        { label: "Filtros", detail: "Por salud, por estado (en marcha, en pausa o con muestra por aprobar) y por tipo. Al principio salen solo las webs que se leen solas; las anotadas a mano están en «Canales». Los filtros quedan en la dirección de la página: se puede copiar para enseñar lo mismo." },
        { label: "Ver: Archivados", detail: "Los que alguien quitó de la lista. Abre uno para recuperarlo." },
        { label: "Se lee bien", detail: "La última lectura encontró los productos esperados." },
        { label: "Se lee con fallos", detail: "Se leen los productos, pero a más de 3 de cada 10 les falta el precio." },
        { label: "No se puede leer", detail: "No salió ningún producto, salieron menos de la mitad de lo habitual o la web bloqueó la lectura. Sus ofertas guardadas no se dan por agotadas." },
      ],
    },
    {
      title: "La ficha de un canal",
      actions: [
        { label: "Leer ahora", detail: "Pide una lectura sin esperar a la del día. Empieza en un minuto, más o menos." },
        { label: "Pausar y reanudar", detail: "En pausa no se lee y, si se estaba leyendo, se detiene. Lo que ya se guardó se conserva." },
        { label: "Archivar", detail: "Lo quita de la lista y deja de leerse; si se estaba leyendo, la lectura se cancela. Sus ofertas y sus precios se conservan. Al recuperarlo vuelve con el estado y la hora que tenía." },
        { label: "Si deja de funcionar", detail: "En «Cómo se lee», pulsa «Pedir al asistente que la arregle». Prepara una versión nueva y la compara con la que está en uso, que sigue hasta que apruebes la nueva." },
        { label: "Cambiar la hora", detail: "A qué hora se lee cada día, o que no se lea sola." },
        { label: "Lecturas", detail: "Pulsa una para ver qué encontró, qué falló y qué puedes hacer. Una que está en marcha se puede cancelar desde ahí." },
        { label: "Cómo se lee", detail: "Qué datos se leen, de qué páginas y con qué límites. Aquí se ve la muestra, se aprueba y se vuelve a una versión anterior con «Volver a esta»." },
      ],
    },
  ],
  tips: [
    "Una prueba vale 7 días para aprobar: si es más antigua, repítela.",
    "Si una web bloquea la lectura, no se insiste hasta el día siguiente.",
    "Una oferta se da por no disponible cuando falta en tres lecturas completas de días distintos.",
  ],
  related: [
    { label: "Emparejar", href: "/matching" },
    { label: "Competencias", href: "/competitors" },
    { label: "Ofertas", href: "/offers" },
  ],
}

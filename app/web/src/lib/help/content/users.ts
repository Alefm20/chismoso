import type { ScreenHelp } from "../help-types"

// app/(app)/settings/users · settings/roles · components/app/access/{users,roles}-screen.tsx
export const usersHelp: ScreenHelp = {
  title: "Usuarios y roles",
  summary: "Quién entra en Chismoso y qué puede ver o hacer cada persona.",
  sections: [
    {
      title: "Usuarios",
      actions: [
        { label: "Invitar", detail: "Escribe su correo y elige un rol; solo salen los que tú puedes dar. Copia el enlace y dáselo tú: solo se muestra una vez y vale 7 días." },
        { label: "Retirar", detail: "Anula una invitación que aún no se ha aceptado." },
        { label: "Cambiar el rol", detail: "Elígelo en su fila. Se aplica en cuanto abra otra pantalla." },
        { label: "Contraseña", detail: "Crea un enlace de un solo uso, de una hora, para que elija otra. Quien la olvida lo pide en la entrada y queda en Auditoría." },
        { label: "Desactivar", detail: "Sale de todos sus equipos y deja de tener acceso a los datos de la empresa hasta que pulses «Reactivar». No se borra nada." },
      ],
    },
    {
      title: "Roles",
      actions: [
        { label: "Ver los permisos", detail: "Elige un rol y mira la tabla. Los de fábrica no se cambian." },
        { label: "Nuevo rol", detail: "Ponle nombre y marca lo que puede hacer. Pulsa «Guardar permisos» al terminar. Solo puedes dar permisos que tú tienes." },
        { label: "Dar más permisos a un rol", detail: "Anula las invitaciones y los enlaces de contraseña pendientes de ese rol." },
        { label: "Archivar", detail: "Solo si nadie lo tiene." },
      ],
    },
  ],
  tips: ["El asistente ve y hace lo mismo que el rol de quien lo usa. Usarlo y confirmar lo que propone son dos permisos distintos, los dos en la fila «Asistente» de la tabla de permisos.", "No puedes cambiar tu propio rol ni desactivarte: tiene que hacerlo otra persona.", "Tu contraseña se cambia desde el icono de tu cuenta, arriba a la derecha.", "Al salir se cierra tu sesión en todos tus equipos."],
  related: [
    { label: "Usuarios", href: "/settings/users" },
    { label: "Roles", href: "/settings/roles" },
    { label: "Auditoría", href: "/audit" },
  ],
}

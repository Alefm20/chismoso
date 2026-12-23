import type { ScreenHelp } from "../help-types"

// app/(app)/settings/users/page.tsx · settings/roles/page.tsx · en preparación
export const usersHelp: ScreenHelp = {
  title: "Usuarios y roles",
  summary: "Quién entra en Chismoso y qué puede ver o hacer cada persona.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Invitar y desactivar usuarios", detail: "Cada persona entra con su propia cuenta." },
        { label: "Asignar un rol a cada persona", detail: "El rol decide qué pantallas y acciones tiene." },
        { label: "Definir los permisos de cada rol", detail: "Hay roles preparados y podrás crear otros." },
      ],
    },
  ],
  related: [
    { label: "Usuarios", href: "/settings/users" },
    { label: "Roles", href: "/settings/roles" },
    { label: "Auditoría", href: "/audit" },
  ],
}

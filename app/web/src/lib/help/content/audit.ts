import type { ScreenHelp } from "../help-types"

// app/(app)/audit/page.tsx · en preparación
export const auditHelp: ScreenHelp = {
  title: "Auditoría",
  summary: "El registro de quién hizo qué y cuándo: personas, agente y sistema.",
  sections: [
    {
      title: "Qué podrás hacer",
      description: "Esta pantalla está en preparación: todavía no muestra datos.",
      actions: [
        { label: "Buscar en el registro", detail: "Por persona, acción o fecha." },
        { label: "Ver qué cambió en cada acción", detail: "El dato de antes y el de después." },
      ],
    },
  ],
  tips: ["Mientras tanto, los últimos eventos están en Centro del agente › Auditoría."],
  related: [
    { label: "Usuarios", href: "/settings/users" },
    { label: "Centro del agente", href: "/agent" },
  ],
}

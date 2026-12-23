import type { ScreenHelp } from "../help-types"

// app/(app)/audit/page.tsx · components/app/access/audit-screen.tsx
export const auditHelp: ScreenHelp = {
  title: "Auditoría",
  summary: "El registro de quién hizo qué y cuándo: personas, agente y sistema. No se puede cambiar ni borrar.",
  sections: [
    {
      title: "Qué puedes hacer",
      actions: [
        { label: "Filtrar", detail: "Por lo que se hizo, desde dónde y, en «Más filtros», las fechas. También por persona, si tu rol puede ver los usuarios: sin eso, los nombres salen como «Una persona»." },
        { label: "Ver qué cambió", detail: "Abre una línea: verás el dato de antes y el de después. Algunas acciones, como cerrar la sesión, no guardan esos datos. Entrar en Chismoso no queda anotado." },
      ],
    },
  ],
  tips: ["Si el asistente propuso un cambio, verás quién lo pidió y quién lo confirmó o lo rechazó.", "Si alguien olvidó su contraseña, busca «Alguien pidió recuperar su contraseña» y dale un enlace desde Usuarios."],
  related: [
    { label: "Usuarios", href: "/settings/users" },
    { label: "Centro del agente", href: "/agent" },
  ],
}

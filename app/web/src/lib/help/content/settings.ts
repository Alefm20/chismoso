import type { ScreenHelp } from "../help-types"

// app/(app)/settings/page.tsx · components/app/settings/*
export const settingsHelp: ScreenHelp = {
  title: "Configuración",
  summary: "Qué puede hacer el agente solo: políticas de autonomía, presupuestos diarios y parada de emergencia.",
  sections: [
    {
      title: "Autonomía",
      actions: [
        { label: "Nivel por acción", detail: "Autónomo: lo hace solo. Preparar para aprobar: lo deja como sugerencia. Enviar siempre requiere tu aprobación." },
      ],
    },
    {
      title: "Presupuestos",
      actions: [{ label: "Límites diarios", detail: "Ejecuciones de Claude, tokens y búsquedas al día. Al agotarse, te avisa y sigue sin IA." }],
    },
    {
      title: "Parada de emergencia",
      actions: [{ label: "Activar", detail: "Detiene todo el trabajo en segundo plano y bloquea las confirmaciones con efectos hasta que la desactives. No borra nada." }],
    },
  ],
  related: [{ label: "Centro del agente", href: "/agent" }],
}

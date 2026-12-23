import type { ScreenHelp } from "../help-types"

// app/(app)/settings/page.tsx · components/app/settings/*
export const settingsHelp: ScreenHelp = {
  title: "Configuración",
  summary: "Qué puede hacer el agente solo: políticas de autonomía, presupuestos diarios y parada de emergencia. Y si está listo el lector con navegador.",
  sections: [
    {
      title: "Autonomía",
      actions: [
        { label: "Nivel por acción", detail: "Para buscar y para evaluar: «Lo hace solo», «Lo prepara y espera» (queda como sugerencia) o «Siempre lo aprueba una persona». Enviar algo fuera siempre lo aprueba una persona." },
      ],
    },
    {
      title: "Presupuestos",
      actions: [{ label: "Límites diarios", detail: "Ejecuciones de Claude y tokens al día, para los agentes programados y los planes; el chat no cuenta. Al agotarse, te avisa y esos trabajos esperan al día siguiente. El límite de búsquedas se guarda, pero todavía no frena nada." }],
    },
    {
      title: "Parada de emergencia",
      actions: [{ label: "Activar", detail: "Detiene el trabajo en segundo plano: agentes, planes, lectura de webs y de la tienda. Tampoco se puede confirmar lo que propone el asistente hasta que la desactives. No borra nada." }],
    },
    {
      title: "Lector con navegador",
      description: "Es opcional: solo lo necesitan las tiendas que enseñan sus precios al abrirlas en un navegador.",
      actions: [{ label: "Comprobar otra vez", detail: "Dice si está conectado, sin configurar o caído. Se instala en el servidor, no desde aquí." }],
    },
  ],
  tips: [
    "Esto vale para toda la empresa. El asistente, además, nunca puede hacer más que la persona que lo usa.",
    "El modelo se elige en cada conversación, dentro del chat.",
  ],
  related: [{ label: "Centro del agente", href: "/agent" }],
}

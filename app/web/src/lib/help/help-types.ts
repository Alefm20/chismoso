// Ayuda contextual del header (REQ-083, DEC-068): una entrada por pantalla,
// resuelta por la ruta. El contenido describe lo que hace el código real.

export interface HelpAction {
  /** Lo que la persona ve o pulsa (botón, columna, filtro…). */
  label: string
  /** Qué hace y cuándo usarlo. */
  detail: string
}

export interface HelpSection {
  title: string
  description?: string
  actions: HelpAction[]
}

export interface ScreenHelp {
  title: string
  /** Para qué sirve la pantalla, en una o dos frases. */
  summary: string
  sections: HelpSection[]
  tips?: string[]
  related?: { label: string; href: string }[]
}

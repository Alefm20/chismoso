"use client"

import { usePathname } from "next/navigation"
import { cn } from "cn"

/** Rutas a pantalla completa: sin cabecera, barra lateral ni bandejas de la app. */
export const IMMERSIVE_PATHS = ["/assistant"]

export function isImmersive(pathname: string | null) {
  return pathname !== null && IMMERSIVE_PATHS.includes(pathname)
}

/** Rutas ajustadas al alto de la ventana (desde md): cabecera, filtros y
 * paginación quedan siempre visibles y solo hace scroll la tabla de la pantalla.
 * La pantalla debe repartir el alto (p. ej. `DataTable fill`). En móvil, scroll de página. */
export const FIT_PATHS = ["/companies"]

export function isFit(pathname: string | null) {
  return pathname !== null && FIT_PATHS.includes(pathname)
}

// El marco del dashboard. Vive en el mismo layout (y bajo el mismo
// AssistantProvider) para que entrar en el chat no corte una respuesta en curso.
export function DashboardChrome({
  header,
  sidebar,
  assistant,
  tray,
  children,
}: {
  header: React.ReactNode
  sidebar: React.ReactNode
  assistant: React.ReactNode
  tray: React.ReactNode
  children: React.ReactNode
}) {
  const pathname = usePathname()
  if (isImmersive(pathname)) {
    // [&>*]:min-h-0: el envoltorio de template.tsx (flex) se encoge al alto de
    // la pantalla; sin él crece con la conversación y la caja de texto queda fuera.
    return <div className="flex h-dvh w-full flex-col overflow-hidden [&>*]:min-h-0">{children}</div>
  }
  return (
    <>
      <div className="flex min-h-screen w-full flex-col">
        {header}
        <div className="flex flex-1">
          {sidebar}
          <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
            <div
              className={cn(
                "flex flex-1 flex-col p-6",
                // 3.5rem = alto de la cabecera de la app (h-14), como la barra lateral.
                isFit(pathname) && "md:h-[calc(100dvh-3.5rem)] md:flex-none md:overflow-hidden [&>*]:min-h-0",
              )}
            >
              {children}
            </div>
          </div>
          {assistant}
        </div>
      </div>
      {tray}
    </>
  )
}

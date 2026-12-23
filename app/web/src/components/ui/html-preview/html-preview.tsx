import { cn } from "cn"

// Vista previa aislada de un HTML ajeno (p. ej. un correo): iframe con `sandbox` vacío (sin
// scripts, sin formularios, sin origen propio, sin ventanas) y `srcDoc`, así lo que se ve no puede
// ejecutar nada ni tocar la página. Sistema genérico: no conoce el dominio.
export function HtmlPreview({
  html,
  title,
  className,
}: {
  html: string
  // Nombre accesible del marco (obligatorio: lo lee el lector de pantalla).
  title: string
  className?: string
}) {
  return (
    <iframe
      data-slot="html-preview"
      title={title}
      sandbox=""
      srcDoc={html}
      referrerPolicy="no-referrer"
      loading="lazy"
      // El contenido trae su propio fondo: el marco lo enmarca igual en claro y en oscuro.
      className={cn("h-[28rem] w-full rounded-lg border bg-white", className)}
    />
  )
}

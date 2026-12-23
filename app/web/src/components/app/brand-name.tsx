import { cn } from "@/lib/utils"

/** El nombre de la aplicación. «IA» va en el color principal, como pide el manual de marca. */
export function BrandName({ className }: { className?: string }) {
  return (
    <span className={cn("font-semibold tracking-tight whitespace-nowrap", className)}>
      Vig<span className="text-primary">IA</span>
    </span>
  )
}

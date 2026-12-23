import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";

// Vista previa de un PDF servido por la propia web. Reutilizable: sirve al
// widget y a una página completa.
export function PdfPreview({ src, title, large }: { src: string; title: string; large?: boolean }) {
  return (
    <div className={cn("overflow-hidden rounded-lg border", large && "flex min-h-0 flex-1 flex-col")}>
      <iframe src={`${src}#toolbar=0&view=FitH`} title={title} className={cn("w-full bg-muted", large ? "min-h-0 flex-1" : "h-96")} />
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-1.5 border-t px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <ExternalLink className="size-3.5" aria-hidden /> Abrir en pestaña nueva
      </a>
    </div>
  );
}

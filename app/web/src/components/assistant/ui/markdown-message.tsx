import { useReducedMotion } from "motion/react";
import { Streamdown } from "streamdown";
// Fotogramas de la entrada palabra a palabra (data-sd-animate).
import "streamdown/styles.css";

// Respuesta del asistente con formato Markdown, también a medio llegar. El
// texto puede arrastrar contenido externo (documentos, webs): sin HTML incrustado ni
// imágenes, que harían peticiones a direcciones ajenas.
// `streaming`: el mensaje se está escribiendo; las palabras nuevas entran con
// un fundido y un cursor marca el final (sin fundido si se pide menos movimiento).
export function MarkdownMessage({ content, streaming = false }: { content: string; streaming?: boolean }) {
  const reduced = Boolean(useReducedMotion());
  return (
    <Streamdown
      className="space-y-2 break-words [&_h1]:text-base [&_h2]:text-base [&_h3]:text-sm [&_ol]:pl-1 [&_ul]:pl-1"
      skipHtml
      disallowedElements={["img"]}
      controls={false}
      // Enlace normal en pestaña nueva, sin el diálogo intermedio.
      linkSafety={{ enabled: false }}
      isAnimating={streaming}
      animated={streaming && !reduced ? { animation: "fadeIn", duration: 220 } : false}
      caret={streaming ? "block" : undefined}
    >
      {content}
    </Streamdown>
  );
}

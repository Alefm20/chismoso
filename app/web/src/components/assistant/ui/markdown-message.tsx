import { useReducedMotion } from "motion/react";
import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { Streamdown } from "streamdown";
// Fotogramas de la entrada palabra a palabra (data-sd-animate).
import "streamdown/styles.css";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "";
}

function webUrl(href: unknown): URL | null {
  try {
    // Sin base a propósito: una ruta de esta web escrita por el modelo no es un enlace.
    const url = typeof href === "string" ? new URL(href) : null;
    return url && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
  } catch {
    return null;
  }
}

/** Solo http y https, con el sitio al que lleva a la vista: el texto lo escribe el modelo. */
function SafeLink({ href, children }: ComponentProps<"a">) {
  const url = webUrl(href);
  if (!url) return <span>{children}</span>;
  const same = webUrl(textOf(children))?.href === url.href;
  return (
    <a href={url.href} title={url.href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium break-words text-primary underline underline-offset-4">
      {children}
      {!same && ` (${url.host})`}
    </a>
  );
}
const COMPONENTS = { a: SafeLink };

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
      components={COMPONENTS}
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

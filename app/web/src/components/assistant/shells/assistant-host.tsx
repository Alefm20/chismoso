"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAssistant } from "../state/assistant-provider";
import { useCanDock } from "../state/layout";
import { BackgroundIndicator } from "./background-indicator";
import { DockedSidebar } from "./docked-sidebar";
import { FloatingWidget } from "./floating-widget";
import { LauncherButton } from "./launcher-button";

// Lo que monta el layout, junto al contenido: el atajo Ctrl/⌘ + J y el formato.
export function AssistantHost() {
  const a = useAssistant();
  const canDock = useCanDock();
  const docked = canDock && a.layout === "dock";
  // En su propia página el chat ya está: ni widget, ni panel, ni atajo.
  const onPage = usePathname() === "/assistant";
  // ¿Se viene del panel? Cambia la animación con la que aparece la ventana.
  const [wasDocked, setWasDocked] = useState(false);
  if (docked && !wasDocked) setWasDocked(true);

  useEffect(() => {
    if (onPage) return;
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        a.toggle();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [a, onPage]);

  // Con el composer a la vista (página, widget o panel abiertos) manda el chip del
  // composer; la píldora solo avisa con el chat cerrado.
  const hidden = onPage || a.open;
  const indicator = <BackgroundIndicator onPage={onPage} hidden={hidden} />;

  if (onPage) return indicator;
  if (!docked)
    return (
      <>
        <FloatingWidget fromDock={wasDocked} />
        {indicator}
      </>
    );
  return (
    <>
      <DockedSidebar />
      {!a.open && <LauncherButton />}
      {indicator}
    </>
  );
}

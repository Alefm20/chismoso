"use client";

// Formato elegido (flotante o panel derecho), recordado en el navegador.
import { useSyncExternalStore } from "react";

export type AssistantLayout = "widget" | "dock";

export const DOCK_WIDTH = 420;
/** Por debajo de este ancho no cabe el panel junto al contenido. */
export const DOCK_MEDIA = "(min-width: 1280px)";
const KEY = "findwork.assistant.layout";

export function readLayout(): { layout: AssistantLayout; open: boolean } {
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved === "dock-open") return { layout: "dock", open: true };
    if (saved === "dock") return { layout: "dock", open: false };
  } catch {
    // sin almacenamiento: flotante
  }
  return { layout: "widget", open: false };
}

export function writeLayout(layout: AssistantLayout, open: boolean) {
  try {
    window.localStorage.setItem(KEY, layout === "dock" && open ? "dock-open" : layout);
  } catch {
    // no se recuerda, pero funciona
  }
}

function media() {
  return typeof window.matchMedia === "function" ? window.matchMedia(DOCK_MEDIA) : null;
}

export function useCanDock() {
  return useSyncExternalStore(
    (onChange) => {
      const query = media();
      query?.addEventListener("change", onChange);
      return () => query?.removeEventListener("change", onChange);
    },
    () => media()?.matches ?? false,
    () => false,
  );
}

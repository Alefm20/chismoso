"use client"

import dynamic from "next/dynamic"
import { LoadingState } from "@/components/ds/states/loading-state"

// React Flow solo se descarga al abrir la vista «Relaciones» (no pesa en el resto
// del dashboard) y no se renderiza en servidor.
export const NodeGraphLazy = dynamic(() => import("./node-graph").then((m) => m.NodeGraph), {
  ssr: false,
  loading: () => <LoadingState label="Cargando las relaciones" rows={6} />,
})

"use client"

import dynamic from "next/dynamic"
import { Skeleton } from "@/components/ui/skeleton"

// React Flow solo se descarga al abrir la vista «Grafo» (no pesa en el resto
// del dashboard) y no se renderiza en servidor.
export const NodeGraphLazy = dynamic(() => import("./node-graph").then((m) => m.NodeGraph), {
  ssr: false,
  loading: () => <Skeleton className="h-80 w-full" aria-label="Cargando grafo" />,
})

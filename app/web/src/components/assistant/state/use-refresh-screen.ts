"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { announceDataChange } from "@/lib/api/data-changing-tools";

/** Pone al día la pantalla abierta: lo que trajo el servidor y lo que pidió el navegador. */
export function useRefreshScreen() {
  const router = useRouter();
  return useCallback(() => {
    router.refresh();
    announceDataChange();
  }, [router]);
}

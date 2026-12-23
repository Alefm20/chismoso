"use client";

import { usePathname, useRouter } from "next/navigation";
import { LockIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { loginHref } from "@/lib/session/login-href";

/** Por qué el asistente dejó de contestar: la sesión se cerró, cambiaron los permisos, o una de las dos. */
export type AccessLost = "session" | "permission" | "either";

const TEXT: Record<AccessLost, string> = {
  session: "Tu sesión se ha cerrado. Vuelve a entrar para seguir.",
  permission: "Tus permisos han cambiado y ya no incluyen esto. Si lo necesitas, pídeselo a quien administra los usuarios.",
  either: "La respuesta se detuvo porque tu sesión se cerró o cambiaron tus permisos. Vuelve a entrar para seguir.",
};

/** `onRetry`: olvidar el aviso y volver a probar, además de pedir otra vez los permisos.
 * `draft`: hay algo escrito sin enviar; se dice que no se pierde. */
export function AccessNote({ lost, onRetry, draft = false }: { lost: AccessLost; onRetry: () => void; draft?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-background p-3 text-left text-sm">
      <LockIcon className="size-4 shrink-0 text-destructive" aria-hidden />
      <p className="min-w-48 flex-1">
        {TEXT[lost]}
        {draft && lost !== "permission" && " Lo que tienes escrito se guarda."}
      </p>
      {lost === "permission" ? (
        <Button type="button" size="sm" variant="outline" onClick={() => {
            onRetry();
            router.refresh();
          }}>
          Actualizar la pantalla
        </Button>
      ) : (
        // Con la pestaña (?tab=) en la que esté al pulsar. Carga completa: que no quede en memoria nada, por si entra otra persona.
        <a
          className={buttonVariants({ size: "sm" })}
          href={loginHref(pathname)}
          onClick={(e) => {
            e.currentTarget.href = loginHref(window.location.pathname + window.location.search);
          }}
        >
          Volver a entrar
        </a>
      )}
    </div>
  );
}

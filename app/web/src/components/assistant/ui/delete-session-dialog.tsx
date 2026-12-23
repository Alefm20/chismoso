"use client";

import { useRef } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Confirmación modal antes de eliminar una conversación. El foco empieza en
// Cancelar; el error, si lo hay, se ve aquí mismo.
export function DeleteSessionDialog({ title, open, deleting, error, onCancel, onConfirm }: {
  title: string;
  open: boolean;
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !deleting) onCancel();
      }}
    >
      <DialogContent role="alertdialog" showCloseButton={false} initialFocus={cancelRef}>
        <DialogHeader>
          <DialogTitle>¿Eliminar conversación?</DialogTitle>
          <DialogDescription>
            Se borrará «{title}» con todos sus mensajes. Esta acción no se puede deshacer.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">No se pudo eliminar: {error}</p>
        )}
        <DialogFooter>
          <Button type="button" ref={cancelRef} variant="outline" disabled={deleting} onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" disabled={deleting} onClick={onConfirm}>
            {deleting && <Loader2 className="animate-spin" />} Eliminar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

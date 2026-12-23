"use client";

// Lo escrito y los archivos sin enviar. Va aparte del estado del chat para que
// teclear no repinte la conversación, y para que sobreviva al cambiar de formato.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { forgetDraft, readDraft, writeDraft } from "@/lib/session/browser-person";
import { pickFiles } from "./pick-files";

interface ComposerState {
  draft: string;
  files: File[];
  rejected: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  setDraft: (draft: string) => void;
  /** Escribe en el campo y le devuelve el foco (sugerencias, menú «/»). */
  fill: (text: string) => void;
  addFiles: (incoming: File[]) => void;
  removeFile: (index: number) => void;
  /** Vacía el cuadro. Lo escrito sigue guardado en la pestaña hasta `sent`: si al enviar la sesión ya no vale, no se pierde. */
  clear: () => void;
  sent: (text: string) => void;
  restore: (draft: string, files: File[]) => void;
}

const Context = createContext<ComposerState | undefined>(undefined);

export function ComposerProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [draft, setText] = useState("");
  const [picked, setPicked] = useState<{ files: File[]; rejected: string | null }>({ files: [], rejected: null });
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Lo que se quedó a medias al caducar la sesión (o al recargar), si es de esta persona.
  useEffect(() => {
    const saved = readDraft(userId);
    if (saved) queueMicrotask(() => setText((now) => now || saved));
  }, [userId]);

  const setDraft = useCallback(
    (text: string) => {
      setText(text);
      writeDraft(userId, text);
    },
    [userId],
  );
  const fill = useCallback(
    (text: string) => {
      setDraft(text);
      inputRef.current?.focus();
    },
    [setDraft],
  );
  const addFiles = useCallback((incoming: File[]) => setPicked((p) => pickFiles(p.files, incoming)), []);
  const removeFile = useCallback((index: number) => setPicked((p) => ({ ...p, files: p.files.filter((_, n) => n !== index) })), []);
  const clear = useCallback(() => {
    setText("");
    setPicked({ files: [], rejected: null });
  }, []);
  const restore = useCallback(
    (text: string, files: File[]) => {
      setDraft(text);
      setPicked({ files, rejected: null });
    },
    [setDraft],
  );

  const value = useMemo(
    () => ({ draft, files: picked.files, rejected: picked.rejected, inputRef, setDraft, fill, addFiles, removeFile, clear, sent: forgetDraft, restore }),
    [draft, picked, setDraft, fill, addFiles, removeFile, clear, restore],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useComposer() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("useComposer must be used within an AssistantProvider");
  return ctx;
}

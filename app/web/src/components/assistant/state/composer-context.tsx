"use client";

// Lo escrito y los archivos sin enviar. Va aparte del estado del chat para que
// teclear no repinte la conversación, y para que sobreviva al cambiar de formato.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type RefObject } from "react";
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
  clear: () => void;
  restore: (draft: string, files: File[]) => void;
}

const Context = createContext<ComposerState | undefined>(undefined);

export function ComposerProvider({ children }: { children: React.ReactNode }) {
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<{ files: File[]; rejected: string | null }>({ files: [], rejected: null });
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const fill = useCallback((text: string) => {
    setDraft(text);
    inputRef.current?.focus();
  }, []);
  const addFiles = useCallback((incoming: File[]) => setPicked((p) => pickFiles(p.files, incoming)), []);
  const removeFile = useCallback((index: number) => setPicked((p) => ({ ...p, files: p.files.filter((_, n) => n !== index) })), []);
  const clear = useCallback(() => {
    setDraft("");
    setPicked({ files: [], rejected: null });
  }, []);
  const restore = useCallback((text: string, files: File[]) => {
    setDraft(text);
    setPicked({ files, rejected: null });
  }, []);

  const value = useMemo(
    () => ({ draft, files: picked.files, rejected: picked.rejected, inputRef, setDraft, fill, addFiles, removeFile, clear, restore }),
    [draft, picked, fill, addFiles, removeFile, clear, restore],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useComposer() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("useComposer must be used within an AssistantProvider");
  return ctx;
}

"use client";

import { useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export interface SlashSkill {
  name: string;
  description: string;
}

/**
 * Menú «/»: se abre mientras el texto es solo `/` y el principio de un nombre.
 * Elegir una skill deja `/nombre ` en el campo; quien valida es la API.
 */
export function useSlashMenu(
  draft: string,
  skills: readonly SlashSkill[],
  onPick: (text: string) => void,
) {
  const query = /^\/([a-z0-9-]*)$/.exec(draft)?.[1];
  const [index, setIndex] = useState(0);
  // Esc cierra solo para el texto actual: seguir escribiendo lo reabre.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const open = query !== undefined && dismissed !== draft;
  const matches = open ? skills.filter((s) => s.name.includes(query)) : [];
  const active = Math.min(index, Math.max(matches.length - 1, 0));
  const pick = (name: string) => {
    setIndex(0);
    onPick(`/${name} `);
  };

  /** true si la tecla era del menú (el campo no debe hacer nada más). */
  function onKeyDown(e: KeyboardEvent): boolean {
    if (!open) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // que no cierre el panel
      setDismissed(draft);
      return true;
    }
    if (matches.length === 0) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setIndex((active + step + matches.length) % matches.length);
      return true;
    }
    if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
      e.preventDefault();
      pick(matches[active].name);
      return true;
    }
    return false;
  }

  return { open, matches, active, pick, onKeyDown, hasSkills: skills.length > 0 };
}

/** `known`: ya se sabe qué skills tiene la pantalla. Sin eso no se afirma que no haya. */
export function SlashMenu({ menu, known = true }: { menu: ReturnType<typeof useSlashMenu>; known?: boolean }) {
  if (!menu.open) return null;
  if (menu.matches.length === 0) {
    return (
      <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">
        {menu.hasSkills ? "Ninguna skill coincide." : known ? "Esta pantalla no tiene skills." : "Todavía no han llegado las skills de esta pantalla."}
      </p>
    );
  }
  return (
    <ul role="listbox" aria-label="Skills" className="mx-3 mt-2 max-h-48 overflow-y-auto rounded-lg border border-border p-1">
      {menu.matches.map((s, i) => (
        <li key={s.name} role="option" aria-selected={i === menu.active}>
          <button
            type="button"
            // Con las flechas, la elegida siempre a la vista.
            ref={i === menu.active ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined}
            tabIndex={-1}
            // mousedown: elegir sin que el campo pierda el foco.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => menu.pick(s.name)}
            className={cn("w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted", i === menu.active && "bg-muted")}
          >
            <span className="font-medium">/{s.name}</span>
            <span className="line-clamp-2 text-muted-foreground">{s.description}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

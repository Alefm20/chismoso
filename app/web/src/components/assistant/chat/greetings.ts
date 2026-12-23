"use client";

import { useEffect, useSyncExternalStore } from "react";

// Saludo de la página del chat: franja horaria + un titular al azar que no
// repite el anterior. Se elige al montar el saludo y se renueva cuando
// desaparece (primer mensaje enviado o salir de /assistant).

export const HEADLINES = [
  "¿Qué hacemos hoy?",
  "¿Por dónde empezamos hoy?",
  "¿Qué quieres averiguar?",
  "¿Preparamos un plan?",
  "¿Qué revisamos juntos?",
  "¿Cuál es tu siguiente paso?",
] as const;

// Titulares de cada pantalla; el resto usa los generales. Preguntan, no prometen: lo que se
// puede hacer lo dice la API según la persona. De la ruta más concreta a la más general.
const SCREEN_HEADLINES: readonly (readonly [path: string, headlines: readonly string[]])[] = [
  ["/settings/tiodomin", ["¿Qué quieres saber de la tienda?", "¿Cómo va la tienda?"]],
  ["/settings/users", ["¿Qué quieres saber de los accesos?", "¿Revisamos quién entra?"]],
  ["/settings/roles", ["¿Qué quieres saber de los accesos?", "¿Revisamos quién entra?"]],
  ["/market", ["¿Qué quieres saber del mercado?", "¿Cómo se mueven los precios?"]],
  ["/competitors", ["¿Qué competencia miramos?", "¿Qué está haciendo la competencia?"]],
  ["/offers", ["¿Qué oferta buscas?", "¿Qué precio quieres mirar?"]],
  ["/matching", ["¿Qué ofertas revisamos?", "¿Son el mismo producto?"]],
  ["/products", ["¿Qué producto buscas?", "¿Qué revisamos del catálogo?"]],
  ["/collection", ["¿Cómo fue la última lectura?", "¿Qué canal revisamos?"]],
  ["/rates", ["¿Qué tasa necesitas?", "¿Qué importe convertimos?"]],
  ["/notifications", ["¿Qué aviso miramos?", "¿Qué ha pasado últimamente?"]],
  ["/audit", ["¿Qué cambio buscas?", "¿Quién hizo qué?"]],
];

export function headlinesFor(pathname: string | null): readonly string[] {
  return SCREEN_HEADLINES.find(([path]) => pathname === path || pathname?.startsWith(`${path}/`))?.[1] ?? HEADLINES;
}

export interface Greeting {
  salutation: string;
  headline: string;
}

/** Lo que pinta el servidor (y el primer render del cliente). */
export const DEFAULT_GREETING: Greeting = { salutation: "Hola", headline: HEADLINES[0] };

export function salutationFor(hour: number): string {
  if (hour >= 6 && hour < 13) return "Buenos días";
  if (hour >= 13 && hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

/** Un titular distinto de `last` (si hay más de uno). `random` en [0, 1). */
export function pickHeadline(last: string | null, random: number, list: readonly string[] = HEADLINES): string {
  const pool = list.length > 1 ? list.filter((h) => h !== last) : list;
  return pool[Math.min(pool.length - 1, Math.floor(random * pool.length))];
}

const LAST_KEY = "findwork.assistant.lastHeadline";

function pickGreeting(list: readonly string[]): Greeting {
  let last: string | null = null;
  try {
    last = window.localStorage.getItem(LAST_KEY);
  } catch {
    // sin almacenamiento: puede repetirse
  }
  const headline = pickHeadline(last, Math.random(), list);
  try {
    window.localStorage.setItem(LAST_KEY, headline);
  } catch {
    // no se recuerda
  }
  return { salutation: salutationFor(new Date().getHours()), headline };
}

// Almacén del saludo vigente: estable entre renders hasta que se invalida.
let current: { list: readonly string[]; greeting: Greeting } | null = null;
let pendingReset: ReturnType<typeof setTimeout> | null = null;

function snapshot(list: readonly string[]): Greeting {
  if (current?.list !== list) current = { list, greeting: pickGreeting(list) };
  return current.greeting;
}

const noop = () => () => {};

/** Saludo vigente de una pantalla; cambia al pasar a otra. Al desmontarse, el siguiente que se monte trae otro. */
export function useGreeting(pathname: string | null): Greeting {
  const list = headlinesFor(pathname);
  const greeting = useSyncExternalStore(noop, () => snapshot(list), () => DEFAULT_GREETING);
  useEffect(() => {
    // StrictMode desmonta y vuelve a montar en el acto: la invalidación se
    // aplaza y un nuevo montaje la cancela.
    if (pendingReset) clearTimeout(pendingReset);
    pendingReset = null;
    return () => {
      pendingReset = setTimeout(() => {
        current = null;
        pendingReset = null;
      }, 0);
    };
  }, []);
  return greeting;
}

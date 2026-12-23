"use client";

import { useEffect, useSyncExternalStore } from "react";

// Saludo de la página del chat: franja horaria + un titular al azar que no
// repite el anterior. Se elige al montar el saludo y se renueva cuando
// desaparece (primer mensaje enviado o salir de /assistant).

export const HEADLINES = [
  "¿Qué buscamos hoy?",
  "¿Qué empresa investigamos?",
  "¿Hacia dónde va tu próximo trabajo?",
  "¿Preparamos tu CV para una oferta?",
  "¿A quién le podrías construir una app?",
  "¿Qué oferta revisamos juntos?",
  "¿Buscamos empresas que usen tu stack?",
  "¿Qué negocio necesita una automatización?",
  "¿Exploramos empleadores en tu zona?",
  "¿Por dónde empezamos hoy?",
  "¿Qué clientes salimos a buscar?",
  "¿Cuál es tu siguiente paso?",
] as const;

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

function pickGreeting(): Greeting {
  let last: string | null = null;
  try {
    last = window.localStorage.getItem(LAST_KEY);
  } catch {
    // sin almacenamiento: puede repetirse
  }
  const headline = pickHeadline(last, Math.random());
  try {
    window.localStorage.setItem(LAST_KEY, headline);
  } catch {
    // no se recuerda
  }
  return { salutation: salutationFor(new Date().getHours()), headline };
}

// Almacén del saludo vigente: estable entre renders hasta que se invalida.
let current: Greeting | null = null;
let pendingReset: ReturnType<typeof setTimeout> | null = null;

function snapshot(): Greeting {
  if (!current) current = pickGreeting();
  return current;
}

const noop = () => () => {};

/** Saludo vigente. Al desmontarse, el siguiente que se monte trae otro. */
export function useGreeting(): Greeting {
  const greeting = useSyncExternalStore(noop, snapshot, () => DEFAULT_GREETING);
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

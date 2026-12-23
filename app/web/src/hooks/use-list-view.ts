"use client"

import { useCallback, useEffect, useState } from "react"

export type ListView = "card" | "list"

const STORAGE_KEY = "admin-list-view"

// Module-level pub/sub so every `useListView()` instance on the page (the
// toggle button, the grid container, each card) re-renders in sync the
// instant the preference changes — a `storage` event alone only fires in
// other tabs, not the one that called `setItem`.
const listeners = new Set<(view: ListView) => void>()

function readInitial(): ListView {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === "card" || stored === "list") return stored
  } catch {}
  return "card"
}

function broadcast(next: ListView) {
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {}
  listeners.forEach((listener) => listener(next))
}

/**
 * Shared card/list view preference for admin listing pages, persisted in
 * localStorage and synced in-memory so it stays consistent across Blog,
 * Team, Testimonials, etc. without prop-drilling across the server/client
 * boundary.
 */
export function useListView(): [ListView, (view: ListView) => void] {
  const [view, setView] = useState<ListView>(() => readInitial())

  useEffect(() => {
    listeners.add(setView)
    return () => {
      listeners.delete(setView)
    }
  }, [])

  const update = useCallback((next: ListView) => {
    broadcast(next)
  }, [])

  return [view, update]
}

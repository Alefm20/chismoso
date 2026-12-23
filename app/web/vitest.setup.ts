import { configure } from "@testing-library/dom"

// El segundo por defecto de `findBy…` no alcanza con el equipo cargado (Tasas fallaba a ratos).
if (typeof document !== "undefined") configure({ asyncUtilTimeout: 4000 })

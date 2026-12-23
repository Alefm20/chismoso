import L from "leaflet"

// leaflet.markercluster (UMD) se engancha al `L` global: se expone antes de
// importarlo. Solo se carga en cliente (el mapa va con dynamic ssr:false).
;(window as unknown as { L: typeof L }).L = L

export { L }

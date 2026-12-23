"use client"

import "leaflet/dist/leaflet.css"
import "leaflet.markercluster/dist/MarkerCluster.css"
import { L } from "./leaflet-global"
import "leaflet.markercluster"
import { useEffect, useRef } from "react"
import { MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet"
import type { MapBounds } from "./map-style"

export interface CanvasPoint {
  id: string
  lat: number
  lng: number
  name: string
  color: string
  /** Forma distinta (rombo) cuando hay señales de contratación: el color no es el único canal. */
  signals: boolean
  tooltip: string
}

export type BaseLayer = "map" | "satellite"

const LAYERS: Record<BaseLayer, { url: string; attribution: string; maxZoom: number }> = {
  // Atribución obligatoria de OpenStreetMap (ODbL).
  map: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
    maxZoom: 18,
  },
}

// Leaflet solo vigila el tamaño de la ventana: avisarle si cambia su hueco
// (p. ej. al fijar el asistente a la derecha).
function KeepSize() {
  const map = useMap()
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])
  return null
}

function markerIcon(point: CanvasPoint, emphasis: "none" | "hover" | "selected") {
  const size = emphasis === "selected" ? 24 : emphasis === "hover" ? 20 : 16
  const ring = emphasis === "selected" ? 4 : emphasis === "hover" ? 3 : 1
  const shape = point.signals ? "border-radius:3px;transform:rotate(45deg);" : "border-radius:9999px;"
  return L.divIcon({
    className: "findwork-marker",
    html: `<span style="display:block;width:${size}px;height:${size}px;${shape}background:${point.color};border:2px solid white;box-shadow:0 0 0 ${ring}px rgba(0,0,0,${emphasis === "none" ? 0.4 : 0.7})"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

type ColoredMarker = L.Marker & { options: L.MarkerOptions & { color?: string } }

// Cluster: el número y un anillo cónico con la proporción de colores de sus
// hijos, para ver la composición sin abrirlo.
function clusterIcon(cluster: L.MarkerCluster) {
  const counts = new Map<string, number>()
  for (const m of cluster.getAllChildMarkers() as ColoredMarker[]) {
    const c = m.options.color ?? "#6b7280"
    counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  const total = cluster.getChildCount()
  let acc = 0
  const stops = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([color, n]) => {
      const from = (acc / total) * 360
      acc += n
      return `${color} ${from}deg ${(acc / total) * 360}deg`
    })
  const size = total < 10 ? 38 : total < 100 ? 44 : 52
  return L.divIcon({
    className: "findwork-cluster",
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:conic-gradient(${stops.join(",")});display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.4)"><span style="width:${size - 14}px;height:${size - 14}px;border-radius:9999px;background:#fff;color:#111;font:600 12px/1 system-ui;display:flex;align-items:center;justify-content:center">${total}</span></div>`,
    iconSize: [size, size],
  })
}

function Markers({
  points,
  selectedId,
  hoveredId,
  onSelect,
  fitKey,
}: {
  points: CanvasPoint[]
  selectedId: string | null
  hoveredId: string | null
  onSelect: (id: string) => void
  fitKey: string
}) {
  const map = useMap()
  const markers = useRef(new Map<string, { marker: L.Marker; point: CanvasPoint }>())
  const emphasized = useRef<{ selected: string | null; hovered: string | null }>({ selected: selectedId, hovered: hoveredId })
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null)

  // Los marcadores se rehacen solo cuando cambia el conjunto de puntos.
  useEffect(() => {
    const registry = markers.current
    const cluster = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 50,
      iconCreateFunction: clusterIcon,
    })
    for (const point of points) {
      const emphasis = point.id === emphasized.current.selected ? "selected" : point.id === emphasized.current.hovered ? "hover" : "none"
      const marker = L.marker([point.lat, point.lng], {
        icon: markerIcon(point, emphasis),
        title: point.name,
        alt: point.name,
        keyboard: true,
        // @ts-expect-error opción propia, la lee clusterIcon
        color: point.color,
      })
      marker.bindTooltip(point.tooltip, { direction: "top", offset: [0, -8] })
      marker.on("click", () => onSelect(point.id))
      marker.on("keypress", (e) => {
        const key = (e.originalEvent as KeyboardEvent).key
        if (key === "Enter" || key === " ") onSelect(point.id)
      })
      cluster.addLayer(marker)
      registry.set(point.id, { marker, point })
    }
    map.addLayer(cluster)
    clusterRef.current = cluster
    return () => {
      map.removeLayer(cluster)
      registry.clear()
      clusterRef.current = null
    }
  }, [map, points, onSelect])

  // Cambiar selección/hover solo repinta los iconos afectados.
  useEffect(() => {
    const prev = emphasized.current
    emphasized.current = { selected: selectedId, hovered: hoveredId }
    const touched = new Set([prev.selected, prev.hovered, selectedId, hoveredId])
    for (const id of touched) {
      const entry = id ? markers.current.get(id) : undefined
      if (!entry) continue
      const emphasis = id === selectedId ? "selected" : id === hoveredId ? "hover" : "none"
      entry.marker.setIcon(markerIcon(entry.point, emphasis))
      if (emphasis !== "none") entry.marker.setZIndexOffset(1000)
      else entry.marker.setZIndexOffset(0)
    }
  }, [selectedId, hoveredId])

  // Al seleccionar (p. ej. desde la lista) se lleva el punto a la vista,
  // abriendo su cluster si hace falta.
  useEffect(() => {
    if (!selectedId) return
    const entry = markers.current.get(selectedId)
    const cluster = clusterRef.current
    if (!entry || !cluster) return
    cluster.zoomToShowLayer(entry.marker, () => {
      const target = entry.marker.getLatLng()
      if (!map.getBounds().pad(-0.15).contains(target)) map.panTo(target)
    })
  }, [map, selectedId])

  // Encaja la vista al cambiar el conjunto de resultados (filtros), no al
  // marcar u ocultar categorías de la leyenda: eso lo decide `fitKey`.
  useEffect(() => {
    if (points.length === 0) return
    map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), {
      padding: [48, 48],
      maxZoom: 15,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey])

  return null
}

function Bridge({
  onReady,
  onBounds,
}: {
  onReady: (map: L.Map) => void
  onBounds: (bounds: MapBounds) => void
}) {
  const map = useMap()
  useEffect(() => {
    onReady(map)
    const b = map.getBounds()
    onBounds({ minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast() })
  }, [map, onReady, onBounds])
  useMapEvents({
    moveend: () => {
      const b = map.getBounds()
      onBounds({ minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast() })
    },
  })
  return null
}

export default function MapCanvas({
  points,
  selectedId,
  hoveredId,
  onSelect,
  baseLayer,
  fitKey,
  onReady,
  onBounds,
}: {
  points: CanvasPoint[]
  selectedId: string | null
  hoveredId: string | null
  onSelect: (id: string) => void
  baseLayer: BaseLayer
  fitKey: string
  onReady: (map: L.Map) => void
  onBounds: (bounds: MapBounds) => void
}) {
  const layer = LAYERS[baseLayer]
  return (
    <MapContainer
      center={[40.4168, -3.7038]}
      zoom={5}
      zoomControl={false}
      scrollWheelZoom
      className={`companies-map h-full w-full ${baseLayer === "satellite" ? "map-satellite" : ""}`}
    >
      <KeepSize />
      <TileLayer key={baseLayer} attribution={layer.attribution} url={layer.url} maxZoom={layer.maxZoom} />
      <Bridge onReady={onReady} onBounds={onBounds} />
      <Markers points={points} selectedId={selectedId} hoveredId={hoveredId} onSelect={onSelect} fitKey={fitKey} />
    </MapContainer>
  )
}

export interface CompanyColumnDef {
  id: string
  label: string
  defaultVisible: boolean
  /** Ancho inicial en px (80–600); el usuario lo cambia arrastrando el borde. */
  size: number
  /** Primera columna: no se oculta ni se reordena. */
  fixed?: boolean
}

// El orden del array es el orden por defecto; el usuario lo cambia arrastrando
// la cabecera y su preferencia se guarda por navegador (useTablePreferences).
export const COMPANY_COLUMNS: CompanyColumnDef[] = [
  { id: "name", label: "Nombre", defaultVisible: true, size: 240, fixed: true },
  { id: "relationship", label: "Relación", defaultVisible: true, size: 120 },
  { id: "type", label: "Tipo", defaultVisible: false, size: 130 },
  { id: "industry", label: "Sector", defaultVisible: true, size: 160 },
  { id: "location", label: "Ubicación", defaultVisible: true, size: 180 },
  { id: "size", label: "Tamaño", defaultVisible: false, size: 110 },
  { id: "technologies", label: "Tecnologías", defaultVisible: true, size: 240 },
  { id: "certainty", label: "Certeza", defaultVisible: false, size: 180 },
  { id: "status", label: "Estado", defaultVisible: true, size: 120 },
  { id: "score", label: "Encaje", defaultVisible: true, size: 130 },
  { id: "discoveredBy", label: "Origen", defaultVisible: false, size: 130 },
  { id: "links", label: "Web/LinkedIn", defaultVisible: true, size: 140 },
  { id: "contacts", label: "Contactos", defaultVisible: true, size: 100 },
  { id: "createdAt", label: "Fecha", defaultVisible: false, size: 120 },
]

export const COMPANY_TABLE_ID = "companies"

/** Clave antigua (solo visibilidad); useTablePreferences la migra y la borra. */
export const COMPANY_COLUMN_STORAGE_KEY = "findwork.companies-table.visible-columns"

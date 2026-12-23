export interface OpportunityColumnDef {
  id: string
  label: string
  defaultVisible: boolean
}

export const OPPORTUNITY_COLUMNS: OpportunityColumnDef[] = [
  { id: "title", label: "Título", defaultVisible: true },
  { id: "company", label: "Empresa", defaultVisible: true },
  { id: "certainty", label: "Certeza", defaultVisible: true },
  { id: "lifecycle", label: "Estado", defaultVisible: true },
  { id: "modality", label: "Modalidad", defaultVisible: true },
  { id: "source", label: "Fuente", defaultVisible: true },
  { id: "originalUrl", label: "Enlace", defaultVisible: true },
  { id: "assessment", label: "Encaje", defaultVisible: true },
  { id: "actions", label: "Acciones", defaultVisible: true },
]

export const OPPORTUNITY_COLUMN_STORAGE_KEY = "findwork.opportunities-table.visible-columns"

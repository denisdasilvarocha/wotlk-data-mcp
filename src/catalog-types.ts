export interface CatalogRecord {
  type: string
  id: string
  name: string
  source: string
  locator: string
  summary?: Record<string, unknown>
  detail?: Record<string, unknown>
}

export interface CatalogLink {
  fromType: string
  fromId: string
  relation: string
  toType: string
  toId: string
  source: string
  detail?: Record<string, unknown>
}

export interface Source {
  id: string
  revision: string
  build: 12340
  input: string
  sha256: string
  redistribution: string
  purpose: string
  status: 'loaded' | 'skipped' | 'missing'
  rows: number
  reason?: string
  types: string[]
}

export interface CatalogWriter {
  record(record: CatalogRecord): void
  link(link: CatalogLink): void
  source(source: Source): void
}

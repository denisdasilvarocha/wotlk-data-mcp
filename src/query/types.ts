import type { CatalogLink, CatalogRecord, Source } from '../catalog-types.ts'
import type { Request } from '../lookup/schema.ts'

export type CoverageStatus = 'loaded' | 'partial' | 'missing'
export type CoverageMode = NonNullable<Request['coverage']>
export type Direction = 'outgoing' | 'incoming'
export type RecordKey = Pick<CatalogRecord, 'type' | 'id'>
export type SearchFilters = NonNullable<Request['filters']>
type Page = Pick<Request, 'cursor' | 'limit' | 'coverage'>
export type SearchArgs = Page & Pick<Request, 'query' | 'match' | 'types' | 'filters'>
export type CoverageArgs = Page & Pick<Request, 'types' | 'includeSources'>
export type RelationshipArgs = Page &
  RecordKey &
  Pick<Request, 'direction' | 'relation'> & {
    view?: 'detail' | 'summary'
  }

export interface DomainCoverage {
  type: string
  status: CoverageStatus
  missing?: (Pick<Source, 'id' | 'input' | 'reason'> & { status: 'skipped' | 'missing' })[]
}

export interface CoverageResult {
  status: CoverageStatus
  domains: DomainCoverage[]
  domainCounts?: Record<CoverageStatus, number>
  sources?: Source[]
  importCommand?: string
}

interface QuerySuggestions {
  types?: Record<string, string[]>
  records?: SuggestedRecord[]
  relation?: string[]
}

export interface QueryCoverage {
  coverage: CoverageResult
  unknownTypes?: string[]
  suggestions?: QuerySuggestions
}

export type SearchSummary = Pick<CatalogRecord, 'type' | 'id' | 'name' | 'summary'>

type CraftingSpell = Pick<CatalogRecord, 'id'> &
  Partial<Pick<CatalogRecord, 'name' | 'source' | 'locator'>>

export interface SearchResult extends QueryCoverage {
  records: (SearchSummary &
    Partial<Pick<CatalogRecord, 'source' | 'locator'>> & { craftingSpells?: CraftingSpell[] })[]
  nextCursor?: string
}

export type CompactRecord = Omit<CatalogRecord, 'detail'>
export type DetailArgs = RecordKey & { coverage?: CoverageMode; view?: 'full' | 'compact' }

export interface CompactDetailResult extends QueryCoverage {
  record: CompactRecord | null
}

export interface DetailResult extends QueryCoverage {
  record: CatalogRecord | null
  source?: Source
}

export interface Relationship extends CatalogLink {
  locator?: string
  direction: Direction
  record: SearchSummary | null
  fromAvailable: boolean
  targetAvailable: boolean
}

export interface RelationshipContext extends QueryCoverage {
  recordAvailable: boolean
  relationshipStatus: 'known' | 'unknown'
}

export interface RelationshipResult extends RelationshipContext {
  links: Relationship[]
  nextCursor?: string
}

export interface RelationshipSummary extends RelationshipContext {
  groups: { direction: Direction; relation: string; relatedType: string; count: number }[]
}

export type SuggestedRecord = Pick<CatalogRecord, 'type' | 'id' | 'name'>

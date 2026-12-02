export type WorldRow = Record<string, string | number | null>

export interface RowEvidence {
  table: string
  row: WorldRow
  id: string
  link(
    this: void,
    fromType: string,
    fromId: string | number | null | undefined,
    relation: string,
    toType: string,
    toId: string | number | null | undefined,
    fields?: Record<string, unknown>
  ): void
  group(this: void, type: string, id: string, name: string, locator: string): boolean
}

type Reference = [column: string, type: string, relation: string]

export interface TableDefinition {
  purpose: string
  types: string[]
  key: string[]
  entity?: string
  names?: string[]
  summary?: (row: WorldRow) => Record<string, unknown>
  refs?: Reference[]
  write?: (evidence: RowEvidence) => void
}

export function numeric(value: WorldRow[string] | undefined): number {
  return typeof value === 'number' ? value : 0
}

export function present(value: WorldRow[string] | undefined): value is string | number {
  return typeof value === 'number' ? value > 0 : typeof value === 'string' && value.length > 0
}

export function entity(
  type: string,
  purpose: string,
  key: string[],
  fields: Omit<TableDefinition, 'purpose' | 'types' | 'key' | 'entity'> = {}
): TableDefinition {
  return { purpose, types: [type], entity: type, key, ...fields }
}

export function links(
  purpose: string,
  key: string[],
  write: (evidence: RowEvidence) => void
): TableDefinition {
  return { purpose, types: [], key, write }
}

export function stagedRow(
  type: string,
  purpose: string,
  key: string[],
  owner: [string, string, string],
  refs: Reference[] = [],
  names: string[] = []
): TableDefinition {
  const [ownerType, column, relation] = owner
  return entity(type, purpose, key, {
    names,
    refs,
    write({ id, row, link }) {
      link(ownerType, row[column], relation, type, id)
    }
  })
}

export function lootId(table: string, entry: string | number): string {
  return `${table}:${entry}`
}

export function linkLoot(
  evidence: RowEvidence,
  fromType: string,
  fromId: string | number,
  relation: string,
  table: string,
  entry: WorldRow[string] | undefined
): void {
  if (present(entry)) {
    evidence.link(fromType, fromId, relation, 'loot-table', lootId(table, entry))
  }
}

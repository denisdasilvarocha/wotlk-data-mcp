import type { CatalogWriter } from '../catalog-types.ts'

type DbcValue = string | number | (string | number)[]
export type DbcFields = Record<string, DbcValue>

export type Relation = [relation: string, targetType: string]
export type RowLink = (
  relation: string,
  targetType: string,
  value?: DbcValue,
  detail?: Record<string, unknown>
) => void

export function slots(value: DbcValue | undefined): (string | number)[] {
  return Array.isArray(value) ? value : []
}

export function dbId(value: DbcValue | undefined, min = 1): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min) {
    return String(value)
  }
  return undefined
}

export function rowLink(
  writer: CatalogWriter,
  source: string,
  fromType: string,
  fromId: string
): RowLink {
  return (relation, toType, value, detail): void => {
    const toId = dbId(value, toType === 'map' ? 0 : 1)
    if (toId !== undefined) {
      writer.link({ fromType, fromId, relation, toType, toId, source, detail })
    }
  }
}

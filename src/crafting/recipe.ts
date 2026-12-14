import { parseObject, textColumn } from '../query-primitives.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { Row } from '../query-primitives.ts'
import type { SQLOutputValue } from 'node:sqlite'

export type Ref = Pick<CatalogRecord, 'id' | 'name' | 'source' | 'locator'>

export interface Recipe {
  spell: Ref
  yieldPerCraft: number
  reagents: Map<string, number>
}

export interface Issue {
  code: string
  itemId: string
  spells?: Ref[]
  spellId?: string
  castItemId?: string
  path?: string[]
}

export function ref(row: Row): Ref {
  return {
    id: textColumn(row, 'id'),
    name: textColumn(row, 'name'),
    source: textColumn(row, 'source'),
    locator: textColumn(row, 'locator')
  }
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function fixedYield(
  fields: Record<string, unknown>,
  itemId: string,
  stack: SQLOutputValue
): number | 'unknown-yield' | 'variable-yield' {
  const { Effect, EffectItemType } = fields
  if (!Array.isArray(Effect) || !Array.isArray(EffectItemType)) {
    return 'unknown-yield'
  }
  const slot = Effect.findIndex(
    (effect, i) => effect === 24 && String(EffectItemType[i]) === itemId
  )
  if (slot < 0 || Effect.some((effect, i) => i !== slot && effect !== 0)) {
    return 'unknown-yield'
  }
  function field(values: unknown): unknown {
    return Array.isArray(values) ? values[slot] : undefined
  }
  const base = field(fields.EffectBasePoints)
  const die = field(fields.EffectDieSides)
  const level = field(fields.EffectRealPointsPerLevel)
  const combo = field(fields.EffectPointsPerCombo)
  if (!integer(base) || !integer(die) || typeof level !== 'number' || typeof combo !== 'number') {
    return 'unknown-yield'
  }
  if ((die !== 0 && die !== 1) || level !== 0 || combo !== 0) {
    return 'variable-yield'
  }
  const count = base + die
  if (!integer(count) || count < 0) {
    return 'unknown-yield'
  }
  if (count <= 1) {
    return 1
  }
  return integer(stack) && stack >= 1 ? Math.min(count, stack) : 'unknown-yield'
}

export function recipeFrom(row: Row, itemId: string, stack: SQLOutputValue): Recipe | Issue {
  const spell = ref(row)
  function problem(code: string): Issue {
    return { code, itemId, spells: [spell] }
  }
  if (!row.detail) {
    return problem('missing-spell-evidence')
  }
  const fields = parseObject(row, 'detail')
  const yieldPerCraft = fixedYield(fields, itemId, stack)
  if (typeof yieldPerCraft === 'string') {
    return problem(yieldPerCraft)
  }
  const { Reagent: ids, ReagentCount: qty } = fields
  if (!Array.isArray(ids) || !Array.isArray(qty) || ids.length > 8 || ids.length !== qty.length) {
    return problem('unknown-reagents')
  }
  const reagents = new Map<string, number>()
  for (const [i, id] of ids.entries()) {
    const n: unknown = qty[i]
    if (id === 0 && n === 0) {
      continue
    }
    if (!integer(id) || id <= 0 || !integer(n) || n <= 0) {
      return problem('unknown-reagents')
    }
    const key = String(id)
    const sum = (reagents.get(key) ?? 0) + n
    if (!integer(sum)) {
      return problem('quantity-overflow')
    }
    reagents.set(key, sum)
  }
  return reagents.size ? { spell, yieldPerCraft, reagents } : problem('unknown-reagents')
}

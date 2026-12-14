import {
  createsItemFilter,
  directFilters,
  directVendorItemPredicate,
  lootPaths,
  vendorItemPredicate
} from '../acquisition.ts'
import { cursorScope, stringArg } from '../query-primitives.ts'
import { isObject } from '../shared/values.ts'

import type { SearchPredicate } from './matches.ts'
import type { SearchArgs, SearchFilters } from './types.ts'
import type { SQLInputValue } from 'node:sqlite'

const itemFilters: Record<string, string> = {
  quality: 'quality = ?',
  armorSubclass: 'armor_subclass = ?',
  inventoryType: "json_extract(summary, '$.inventoryType') = ?",
  minRequiredLevel: 'required_level >= ?',
  maxRequiredLevel: 'required_level <= ?',
  minItemLevel: 'item_level >= ?',
  maxItemLevel: 'item_level <= ?'
}

const filterTypes = new Map<string, string>([
  ...Object.keys(itemFilters).map((key): [string, string] => [key, 'item']),
  ['acquisitionMethod', 'item'],
  ['subsystem', 'offset'],
  ['spellRank', 'spell']
])

function directItemPredicate(filter: string): string {
  return `EXISTS (SELECT 1 FROM links WHERE to_type = 'item' AND to_id = r.id AND ${filter})`
}

const craftItemPredicate = directItemPredicate(directFilters.craft)
const legacyCraftItemPredicate = directItemPredicate(createsItemFilter)
const acquisitionFilters = new Map([
  ['loot', `EXISTS (${lootPaths('r.id')} SELECT 1 FROM owners)`],
  ['vendor', vendorItemPredicate],
  ['craft', craftItemPredicate],
  ['quest', directItemPredicate(directFilters.quest)]
])

function checkRange(filters: SearchFilters, field: 'RequiredLevel' | 'ItemLevel'): void {
  const min = filters[`min${field}`]
  const max = filters[`max${field}`]
  if (min !== undefined && max !== undefined && min > max) {
    throw new Error(`min${field} must be at most max${field}`)
  }
}

export function configureFilters(
  filters: unknown,
  types: string[] | undefined
): {
  types: string[] | undefined
  conditions: string[]
  values: SQLInputValue[]
} {
  const conditions: string[] = []
  const values: SQLInputValue[] = []
  let filterType: string | undefined
  let acquisitionCondition: string | undefined
  if (!isObject(filters)) {
    throw new Error('filters must be an object')
  }
  for (const key of Object.keys(filters).toSorted()) {
    const type = filterTypes.get(key)
    if (!type) {
      throw new Error(`Unsupported filter: ${key}`)
    }
    const value = filters[key]
    if (value === undefined) {
      continue
    }
    if (filterType && filterType !== type) {
      throw new Error('Item, subsystem, and spellRank filters cannot be combined')
    }
    filterType = type
    if (key === 'subsystem') {
      conditions.push('subsystem = ?')
      values.push(stringArg(value, key).toLowerCase())
      continue
    }
    if (key === 'acquisitionMethod') {
      acquisitionCondition = typeof value === 'string' ? acquisitionFilters.get(value) : undefined
      if (!acquisitionCondition) {
        throw new Error('acquisitionMethod must be craft, vendor, quest, or loot')
      }
      continue
    }
    const min = key === 'spellRank' ? 1 : 0
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
      throw new Error(`${key} must be a ${min ? 'positive' : 'nonnegative'} integer`)
    }
    if (key === 'spellRank') {
      conditions.push("json_extract(summary, '$.NameSubtext_lang') = ?")
      values.push(`Rank ${value}`)
    } else {
      conditions.push(itemFilters[key])
      values.push(value)
    }
  }
  if (acquisitionCondition) {
    conditions.push(acquisitionCondition)
  }
  checkRange(filters, 'RequiredLevel')
  checkRange(filters, 'ItemLevel')
  if (filterType && types?.some((type) => type !== filterType)) {
    throw new Error(`The supplied filters require the ${filterType} record type`)
  }
  return { types: filterType ? [filterType] : types, conditions, values }
}

export function searchScope(
  query: string,
  match: SearchArgs['match'],
  { types, conditions, values }: SearchPredicate & { types?: string[] }
): string {
  return cursorScope([
    'search',
    query,
    types,
    conditions.map((condition) => {
      if (condition === vendorItemPredicate) {
        return directVendorItemPredicate
      }
      return condition === craftItemPredicate ? legacyCraftItemPredicate : condition
    }),
    values,
    ...(match === 'contains' ? [] : [match])
  ])
}

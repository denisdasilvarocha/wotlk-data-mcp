import { statement } from '../statements.ts'

import type { RecordKey, SearchArgs } from './types.ts'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

export const searchOrder = 'name_key, type, id'

export interface SearchPredicate {
  conditions: string[]
  values: SQLInputValue[]
  substring?: true
}

export function searchTiers(
  db: DatabaseSync,
  query: string,
  match: SearchArgs['match'],
  alias?: RecordKey
): SearchPredicate[] {
  if (!query) {
    return [{ conditions: [], values: [] }]
  }
  if (match !== 'prefix' && /^[0-9]+$/.test(query)) {
    return [{ conditions: ['id_key = ?'], values: [query] }]
  }

  const pattern = query.replaceAll(/[?*[]/g, '[$&]').replaceAll("'", "['‘’]")
  const hasApostrophe = query.includes("'")
  const exactName = hasApostrophe ? 'name_key GLOB ?' : 'name_key = ?'
  const exactKey = hasApostrophe ? pattern : query
  const prefix = `${pattern}*`
  const aliasMatch = alias ? ' OR (type = ? AND id = ?)' : ''
  const aliasValues = alias ? [alias.type, alias.id] : []
  if (match === 'exact') {
    return [{ conditions: [`(${exactName}${aliasMatch})`], values: [exactKey, ...aliasValues] }]
  }
  if (match === 'prefix') {
    return [{ conditions: [`(name_key GLOB ?${aliasMatch})`], values: [prefix, ...aliasValues] }]
  }

  const idMatches = `SELECT type, id FROM records WHERE id_key ${hasApostrophe ? 'GLOB' : '='} ?`
  const hasId = statement(db, idMatches).get(exactKey)
  const exactId = hasApostrophe ? `(type, id) IN (${idMatches})` : 'id_key = ?'
  const idMatch = hasId ? ` OR ${exactId}` : ''
  const extraValues = hasId ? [exactKey, ...aliasValues] : aliasValues
  const exclusions = [
    ...(hasId ? [`(type, id) NOT IN (${idMatches})`] : []),
    ...(alias ? ['NOT (type = ? AND id = ?)'] : [])
  ]
  const substring = hasApostrophe
    ? { conditions: ['name_key GLOB ?', 'name_key NOT GLOB ?'], values: [`?*${pattern}*`, prefix] }
    : { conditions: ['instr(name_key, ?) > 1'], values: [query] }
  return [
    {
      conditions: [`(${exactName}${idMatch}${aliasMatch})`],
      values: [exactKey, ...extraValues]
    },
    {
      conditions: ['name_key GLOB ?', `NOT (${exactName})`, ...exclusions],
      values: [prefix, exactKey, ...extraValues]
    },
    {
      conditions: [...substring.conditions, ...exclusions],
      values: [...substring.values, ...extraValues],
      substring: true
    }
  ]
}

export function substringCandidate(db: DatabaseSync, query: string): string | undefined {
  const chars = Array.from(query)
  const last = chars.length - 3
  if (
    last < 0 ||
    !statement(db, "SELECT 1 FROM sqlite_schema WHERE name = 'record_name_search'").get()
  ) {
    return undefined
  }
  const grams = new Set(
    [0, last >>> 1, last].map((start) => chars.slice(start, start + 3).join(''))
  )
  return [...grams].map((gram) => `"${gram.replaceAll('"', '""')}"`).join(' ')
}

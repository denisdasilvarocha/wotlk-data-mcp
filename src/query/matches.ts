import { statement } from '../statements.ts'
import { placeholders } from './names.ts'

import type { RecordKey, SearchArgs } from './types.ts'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

export const searchOrder = 'name_key, type, id'

export interface SearchPredicate {
  conditions: string[]
  values: SQLInputValue[]
  substring?: true
}

function apostropheMatch(query: string, pattern: string): { test: string; keys: string[] } {
  const [first, ...parts] = query.split("'")
  if (parts.length > 2) {
    return { test: 'GLOB ?', keys: [pattern] }
  }
  let keys = [first]
  for (const part of parts) {
    keys = keys.flatMap((key) => ["'", '‘', '’'].map((mark) => key + mark + part))
  }
  return { test: `IN (${placeholders(keys.length)})`, keys }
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
  const prefix = `${pattern}*`
  const aliasMatch = alias ? ' OR (type = ? AND id = ?)' : ''
  const aliasValues = alias ? [alias.type, alias.id] : []
  if (match === 'prefix') {
    return [{ conditions: [`(name_key GLOB ?${aliasMatch})`], values: [prefix, ...aliasValues] }]
  }

  const hasApostrophe = query.includes("'")
  const { test, keys } = hasApostrophe
    ? apostropheMatch(query, pattern)
    : { test: '= ?', keys: [query] }
  const exactName = `name_key ${test}`
  if (match === 'exact') {
    return [{ conditions: [`(${exactName}${aliasMatch})`], values: [...keys, ...aliasValues] }]
  }
  const idMatches = `SELECT type, id FROM records WHERE id_key ${test}`
  const hasId = statement(db, idMatches).get(...keys)
  const exactId = hasApostrophe ? `(type, id) IN (${idMatches})` : 'id_key = ?'
  const idMatch = hasId ? ` OR ${exactId}` : ''
  const extraValues = hasId ? [...keys, ...aliasValues] : aliasValues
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
      values: [...keys, ...extraValues]
    },
    {
      conditions: ['name_key GLOB ?', `NOT (${exactName})`, ...exclusions],
      values: [prefix, ...keys, ...extraValues]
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

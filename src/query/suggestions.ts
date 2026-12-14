import { normalizeApostrophes, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { searchOrder } from './matches.ts'
import { compareNames } from './names.ts'

import type { SearchPredicate } from './matches.ts'
import type { SuggestedRecord } from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

function editDistance(left: string, right: string, limit: number): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  let beforePrevious = previous
  for (let row = 1; row <= left.length; row++) {
    const current = [row]
    let minimum = row
    for (let column = 1; column <= right.length; column++) {
      const cost = Number(left[row - 1] !== right[column - 1])
      let distance = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + cost
      )
      if (
        row > 1 &&
        column > 1 &&
        left[row - 1] === right[column - 2] &&
        left[row - 2] === right[column - 1]
      ) {
        distance = Math.min(distance, beforePrevious[column - 2] + 1)
      }
      minimum = Math.min(minimum, distance)
      current.push(distance)
    }
    if (minimum > limit) {
      return minimum
    }
    beforePrevious = previous
    previous = current
  }
  return previous[right.length]
}

export function similarTerms(term: string, choices: string[]): string[] {
  const maxDistance = Math.min(3, Math.max(1, Math.floor(term.length / 4)))
  return choices
    .filter((choice) => Math.abs(term.length - choice.length) <= maxDistance)
    .map((choice) => ({ choice, distance: editDistance(term, choice, maxDistance) }))
    .filter(({ distance }) => distance <= maxDistance)
    .toSorted(
      (left, right) => left.distance - right.distance || compareNames(left.choice, right.choice)
    )
    .slice(0, 3)
    .map(({ choice }) => choice)
}

export function suggestRecords(
  db: DatabaseSync,
  query: string,
  types: string[] | undefined,
  filters: SearchPredicate
): SuggestedRecord[] {
  if (query.length < 4 || query.length > 64 || !/^[a-z]{3}/.test(query)) {
    return []
  }
  const leadingType = types?.length === 1 ? types : []
  const typeConstraint = leadingType.length ? 'type = ? AND' : ''
  const where = ['type = ?', 'id = ?', ...filters.conditions].join(' AND ')
  const findName = statement(db, `SELECT name FROM records r WHERE ${where}`)
  const statements = [
    ['<', 'name_key DESC, type DESC, id DESC'],
    ['>=', searchOrder]
  ].map(([comparison, order]) =>
    statement(
      db,
      `
      SELECT ${searchOrder} FROM records
      WHERE ${typeConstraint} name_key GLOB ? AND name_key ${comparison} ?
      ORDER BY ${order} LIMIT 32
    `
    )
  )
  const [first, second, third] = query
  const pivots = new Set([
    query,
    `${second}${first}${query.slice(2)}`,
    `${first}${third}${second}${query.slice(3)}`,
    query.slice(1)
  ])
  const maxDistance = query.length < 8 ? 1 : 2
  const candidates = new Map<string, SuggestedRecord & { distance: number }>()
  for (const pivot of pivots) {
    const prefix = `${pivot.slice(0, 2)}*`
    for (const candidatesQuery of statements) {
      for (const row of candidatesQuery.all(...leadingType, prefix, pivot)) {
        const key = normalizeApostrophes(textColumn(row, 'name_key'))
        if (Math.abs(key.length - query.length) > maxDistance) {
          continue
        }
        const distance = editDistance(query, key, maxDistance)
        if (distance < 1 || distance > maxDistance) {
          continue
        }
        const type = textColumn(row, 'type')
        const id = textColumn(row, 'id')
        const match = findName.get(type, id, ...filters.values)
        if (!match) {
          continue
        }
        candidates.set(JSON.stringify([type, id]), {
          type,
          id,
          name: textColumn(match, 'name'),
          distance
        })
      }
    }
  }
  return [...candidates.values()]
    .toSorted(
      (a, b) =>
        a.distance - b.distance ||
        compareNames(a.name, b.name) ||
        compareNames(a.type, b.type) ||
        compareNames(a.id, b.id)
    )
    .slice(0, 3)
    .map(({ type, id, name }) => ({ type, id, name }))
}

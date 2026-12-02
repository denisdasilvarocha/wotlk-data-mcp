import { createHash } from 'node:crypto'

import type { SQLOutputValue } from 'node:sqlite'

export type Row = Record<string, SQLOutputValue>

const defaultPageSize = 20
const maximumPageSize = 100

export function stringArg(value: unknown, label: string, max = 256): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > max ||
    value.includes('\0')
  ) {
    throw new Error(`${label} must be a nonempty string of at most ${max} characters`)
  }
  return value
}

export function pageSize(limit = defaultPageSize): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumPageSize) {
    throw new Error(`limit must be an integer from 1 to ${maximumPageSize}`)
  }
  return limit
}

export function cursorScope(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url')
}

export function encodeCursor(scope: string, ...position: string[]): string {
  return Buffer.from(JSON.stringify([scope, ...position])).toString('base64url')
}

export function decodeCursor(cursor: string, scope: string, positionSize: number): string[] {
  if (typeof cursor !== 'string' || cursor.length > 4096 || !/^[\w-]+$/.test(cursor)) {
    throw new Error('Invalid cursor')
  }
  try {
    const bytes = Buffer.from(cursor, 'base64url')
    const data: unknown = JSON.parse(bytes.toString())
    if (
      bytes.toString('base64url') === cursor &&
      Array.isArray(data) &&
      data[0] === scope &&
      data.length === positionSize + 1 &&
      data.every((value: unknown): value is string => typeof value === 'string' && value.length > 0)
    ) {
      return data.slice(1)
    }
  } catch {
    throw new Error('Invalid cursor')
  }
  throw new Error('Invalid cursor for this query')
}

export function cursorId(value: string): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id < 0 || String(id) !== value) {
    throw new Error('Invalid cursor position')
  }
  return id
}

export function textColumn(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new Error(`Invalid catalog text column: ${key}`)
  }
  return value
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseObject(row: Row, key: string): Record<string, unknown> {
  const value: unknown = JSON.parse(textColumn(row, key))
  if (!isObject(value)) {
    throw new Error(`Invalid catalog object column: ${key}`)
  }
  return value
}

export function normalizeApostrophes(value: string): string {
  return value.replaceAll(/[‘’]/g, "'")
}

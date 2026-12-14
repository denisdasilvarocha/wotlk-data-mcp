import { worldTables } from '../world-records.ts'

import type { WorldRow } from '../world-records.ts'

export interface Table {
  name: string
  columns: string[]
  rows: number
  comment?: string
  view?: true
}

const escapes: Readonly<Record<string, string>> = {
  '0': '\0',
  b: '\b',
  n: '\n',
  r: '\r',
  t: '\t',
  Z: '\x1a',
  '%': '\\%',
  _: '\\_'
}

function decodeString(value: string): string {
  if (!value.includes('\\') && !value.includes("''")) {
    return value
  }
  return value.replace(/\\(.)|''/g, (_, escaped: string | undefined) =>
    escaped === undefined ? "'" : (escapes[escaped] ?? escaped)
  )
}

function decodeLiteral(value: string): WorldRow[string] {
  if (value === 'NULL') {
    return null
  }
  if (value.startsWith('0x')) {
    return value
  }
  const number = Number(value)
  if (!Number.isFinite(number)) {
    throw new Error(`Invalid SQL numeric literal ${value}`)
  }
  return Number.isInteger(number) && !Number.isSafeInteger(number) ? value : number
}

function readInsert(
  line: string,
  start: number,
  table: Table,
  onRow: (table: string, row: WorldRow) => void
): void {
  const value =
    /[ \t]*(?:'((?:[^'\\]|\\.|'')*)'|(NULL|0x[0-9a-fA-F]+|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))[ \t]*([,)])/y
  const mapped = Object.hasOwn(worldTables, table.name)
  let offset = start

  while (offset < line.length) {
    if (line[offset++] !== '(') {
      throw new Error('Expected a SQL row')
    }
    const row: WorldRow | undefined = mapped ? {} : undefined
    for (let column = 0; column < table.columns.length; column++) {
      const name = table.columns[column]
      value.lastIndex = offset
      const match = value.exec(line)
      const delimiter = column === table.columns.length - 1 ? ')' : ','
      if (match?.[3] !== delimiter) {
        throw new Error(`Invalid value for column ${name}`)
      }
      if (row) {
        const [, quoted, literal] = match
        row[name] = quoted === undefined ? decodeLiteral(literal) : decodeString(quoted)
      }
      offset = value.lastIndex
    }

    table.rows += 1
    if (row) {
      onRow(table.name, row)
    }
    if (line[offset] === ';' && offset + 1 === line.length) {
      return
    }
    if (line[offset++] !== ',') {
      throw new Error('Expected a SQL row separator')
    }
  }
  throw new Error('Unterminated INSERT statement')
}

export async function parseWorldDump(
  lines: AsyncIterable<string> | Iterable<string>,
  onRow: (table: string, row: WorldRow) => void
): Promise<Table[]> {
  const tables = new Map<string, Table>()
  let definition: Table | undefined
  let lineNumber = 0

  for await (const line of lines) {
    lineNumber += 1
    if (definition) {
      const column = /^  `([^`]+)` /.exec(line)
      if (column) {
        definition.columns.push(column[1])
      }
      if (line.startsWith(') ENGINE=')) {
        const comment = / COMMENT='(.*)';$/.exec(line)
        if (comment) {
          definition.comment = decodeString(comment[1])
        }
        definition = undefined
      }
      continue
    }

    const create = /^CREATE TABLE `([^`]+)` \($/.exec(line)
    if (create) {
      definition = { name: create[1], columns: [], rows: 0 }
      tables.set(definition.name, definition)
      continue
    }

    const insert = /^INSERT INTO `([^`]+)` VALUES /.exec(line)
    if (insert) {
      const table = tables.get(insert[1])
      if (!table?.columns.length) {
        throw new Error(`Missing table definition for ${insert[1]}`)
      }
      try {
        readInsert(line, insert[0].length, table, onRow)
      } catch (error) {
        throw new Error(`Cannot read ${table.name} at SQL line ${lineNumber}`, { cause: error })
      }
      continue
    }

    const view = /^-- Final view structure for view `([^`]+)`$/.exec(line)
    if (view) {
      tables.set(view[1], { name: view[1], columns: [], rows: 0, view: true })
    }
  }
  if (definition) {
    throw new Error(`Incomplete table definition for ${definition.name}`)
  }
  return [...tables.values()]
}

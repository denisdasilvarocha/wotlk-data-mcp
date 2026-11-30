import { createWorldRowWriter, worldTables } from './world-records.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { TextDecoder } from 'node:util'

import type { CatalogWriter } from './catalog-types.ts'
import type { WorldRow } from './world-records.ts'
import type { Hash } from 'node:crypto'

const release = 'TDB335.26091'
const revision = 'fbd20a3cd829617a64c27cdf65ed6cfb5f304a8a'
const filename = 'TDB_full_world_335.26091_2026_09_09.sql'
const checksum = '1a6cc61f52ae9e5022a8b91758abc23183297ebd0d7ff24f3a30ceb49c72252e'

interface Table {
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

const operationalTables = new Set([
  'command',
  'disables',
  'game_tele',
  'spell_custom_attr',
  'trinity_string',
  'updates',
  'updates_include',
  'version',
  'warden_checks'
])

const scriptTables = new Set([
  'areatrigger_scripts',
  'battlefield_template',
  'event_scripts',
  'outdoorpvp_template',
  'script_spline_chain_meta',
  'script_spline_chain_waypoints',
  'smart_scripts',
  'spell_script_names',
  'waypoint_scripts'
])

function decodeString(value: string): string {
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
    for (const [column, name] of table.columns.entries()) {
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

async function* dumpLines(path: string, hash: Hash): AsyncGenerator<string> {
  const maxLineBytes = 2 * 1024 * 1024
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunks: AsyncIterable<Buffer> = createReadStream(path)
  let pending = ''
  let pendingBytes = 0

  for await (const chunk of chunks) {
    hash.update(chunk)
    let start = 0
    let end = chunk.indexOf(0x0a)
    while (end !== -1) {
      if (pendingBytes + end - start > maxLineBytes) {
        throw new Error('The world dump contains an oversized SQL line')
      }
      const text = decoder.decode(chunk.subarray(start, end + 1), { stream: true })
      yield pending + text.slice(0, -1)
      pending = ''
      pendingBytes = 0
      start = end + 1
      end = chunk.indexOf(0x0a, start)
    }
    pendingBytes += chunk.length - start
    if (pendingBytes > maxLineBytes) {
      throw new Error('The world dump contains an oversized SQL line')
    }
    if (start < chunk.length) {
      pending += decoder.decode(start === 0 ? chunk : chunk.subarray(start), { stream: true })
    }
  }

  pending += decoder.decode()
  if (pending) {
    yield pending
  }
}

function skipReason(table: Table): string {
  if (table.view) {
    return 'Derived MySQL view'
  }
  if (table.name.endsWith('_locale')) {
    return 'Non-English localization table'
  }
  if (operationalTables.has(table.name)) {
    return 'TrinityCore administration or emulator configuration'
  }
  if (scriptTables.has(table.name)) {
    return 'TrinityCore script behavior or script attachment'
  }
  return 'Gameplay mapping unavailable'
}

export async function importWorld(path: string, writer: CatalogWriter): Promise<void> {
  const instructions = `Extract ${filename} from the official TrinityCore ${release} release and pass the SQL file.`
  try {
    if (!(await stat(path)).isFile()) {
      throw new Error('Expected a regular SQL file')
    }
    const hash = createHash('sha256')
    const tables = await parseWorldDump(dumpLines(path, hash), createWorldRowWriter(writer))
    if (hash.digest('hex') !== checksum) {
      throw new Error('SHA-256 does not match the pinned SQL dump')
    }

    for (const table of tables) {
      const mapping = worldTables[table.name]
      writer.source({
        id: `tdb:${table.name}`,
        revision: `${release}@${revision}`,
        build: 12340,
        input: `${filename}#${table.name}`,
        sha256: checksum,
        redistribution: 'unverified',
        purpose: mapping?.purpose ?? table.comment ?? table.name.replaceAll('_', ' '),
        status: mapping ? 'loaded' : 'skipped',
        rows: table.rows,
        reason: mapping ? undefined : skipReason(table),
        types: mapping?.types ?? []
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Cannot import ${path}. ${message}. ${instructions}`, { cause: error })
  }
}

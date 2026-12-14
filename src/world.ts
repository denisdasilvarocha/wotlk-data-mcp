import { createWorldRowWriter, worldTables } from './world-records.ts'
import { parseWorldDump } from './world/parse.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { TextDecoder } from 'node:util'

import type { CatalogWriter } from './catalog-types.ts'
import type { Table } from './world/parse.ts'
import type { Hash } from 'node:crypto'

export { parseWorldDump }

const release = 'TDB335.26091'
const revision = 'fbd20a3cd829617a64c27cdf65ed6cfb5f304a8a'
const filename = 'TDB_full_world_335.26091_2026_09_09.sql'
const checksum = '1a6cc61f52ae9e5022a8b91758abc23183297ebd0d7ff24f3a30ceb49c72252e'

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

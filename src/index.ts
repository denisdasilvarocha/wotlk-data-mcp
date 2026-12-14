#!/usr/bin/env node
import manifest from '../data/manifest.json' with { type: 'json' }
import { existsSync } from 'node:fs'
import { enableCompileCache } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'

const usage = `wotlk-data-mcp [--db PATH]
wotlk-data-mcp repair
wotlk-data-mcp import [--lua DIR] [--world SQL] [--dbc DIR] [--offsets DIR] [--output PATH]

Serve a read-only build 12340 reference over MCP stdio. Use --db or WOTLK_DATA_DB
to select a database. Otherwise use a local snapshot or download the release
database on the first query. For a private release, set WOTLK_DATA_GITHUB_TOKEN.
Repair verifies the managed release cache, then redownloads it if needed.
Import rebuilds the entire snapshot from the supplied inputs. Include every source
you want to keep. Restart connected MCP clients after replacing their snapshot.`

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const xdg = process.env.XDG_DATA_HOME
  const dataHome = xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'share')
  const dataDirectory = join(dataHome, 'wotlk-data-mcp')
  const local = join(dataDirectory, '12340.sqlite')
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(`${usage}\n`)
    return
  }
  if (args[0] === 'repair') {
    parseArgs({ args: args.slice(1) })
    const { getDatabase } = await import('./database.ts')
    const path = await getDatabase(dataDirectory, manifest, { verify: true })
    process.stdout.write(`Verified ${path}\n`)
    return
  }
  if (args[0] === 'import') {
    const { values } = parseArgs({
      args: args.slice(1),
      options: {
        output: { type: 'string' },
        lua: { type: 'string' },
        offsets: { type: 'string' },
        world: { type: 'string' },
        dbc: { type: 'string' }
      }
    })
    const { output, ...inputs } = values
    if (!Object.keys(inputs).length || Object.values(inputs).some((value) => !value)) {
      throw new Error('Supply at least one input path. See wotlk-data-mcp --help.')
    }
    const { importSnapshot } = await import('./import.ts')
    const path = output ?? process.env.WOTLK_DATA_DB ?? local
    await importSnapshot(path, inputs)
    process.stderr.write(`Wrote ${path}\n`)
    return
  }
  const { values } = parseArgs({ args, options: { db: { type: 'string' } } })
  enableCompileCache()
  const { serve } = await import('./server.ts')
  serve(
    values.db ??
      process.env.WOTLK_DATA_DB ??
      (existsSync(local)
        ? local
        : async (): Promise<string> => {
            const { getDatabase } = await import('./database.ts')
            return getDatabase(dataDirectory, manifest)
          })
  )
}

main().catch((error: unknown) => {
  process.stderr.write(
    `wotlk-data-mcp: ${error instanceof Error ? error.message : String(error)}\n`
  )
  process.exitCode = 1
})

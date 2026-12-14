import packageInfo from '../package.json' with { type: 'json' }
import { catalogProvider } from './catalog-provider.ts'
import { execute } from './lookup/execute.ts'
import { lookupSchema } from './lookup/schema.ts'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { LRUCache } from 'lru-cache'
import { z } from 'zod'

import type { Request } from './lookup/schema.ts'
import type { CallToolResult } from '@modelcontextprotocol/server'
import type { DatabaseSync } from 'node:sqlite'

export function serve(path: string | (() => Promise<string>)): void {
  const getDb = catalogProvider(path)
  serveStdio(() => createServer(getDb), {
    onerror(error): void {
      process.stderr.write(`${error.message}\n`)
    }
  })
}

type Lookup = (request: Request, index: number) => object

export function createLookup(db: DatabaseSync): Lookup {
  const cache = new LRUCache<string, object>({
    max: 256,
    maxSize: 2 * 1024 * 1024,
    maxEntrySize: 64 * 1024,
    sizeCalculation: (data, key): number =>
      Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify(data))
  })

  return function lookup(request: Request, index: number): object {
    const key = JSON.stringify(request)
    const hit = cache.get(key)
    if (hit) {
      return hit
    }
    try {
      const result = readOperation(db, request)
      cache.set(key, result)
      return result
    } catch (error) {
      const message = error instanceof z.ZodError ? z.prettifyError(error) : String(error)
      throw new Error(`requests[${index}] ${request.op}: ${message}`, { cause: error })
    }
  }
}

function readOperation(db: DatabaseSync, request: Request): object {
  if (db.isTransaction) {
    return execute(db, request)
  }
  db.exec('BEGIN')
  try {
    return execute(db, request)
  } finally {
    db.exec('END')
  }
}

function createServer(getDb: () => Promise<DatabaseSync>): McpServer {
  const server = new McpServer(
    { name: packageInfo.name, version: packageInfo.version },
    {
      instructions:
        'Wrath 3.3.5a build 12340. Check rank, faction and difficulty. Unknown means no evidence. Cite source and locator.'
    }
  )
  let lookup: Lookup | undefined

  server.registerTool(
    'lookup',
    {
      description:
        'Batch in order. Prefer typed exact search. Record/links need type + id, sources (loot)/materials item id, lessons NPC id. Brief default. Use compact for links/sources tables, detail for evidence, record facts/full for gameplay/raw. Page 10 via nextCursor.',
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: lookupSchema
    },
    async ({ requests }): Promise<CallToolResult> => {
      if (!lookup) {
        const db = await getDb()
        lookup ??= createLookup(db)
      }
      const data = { results: requests.map(lookup) }
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] }
    }
  )
  return server
}

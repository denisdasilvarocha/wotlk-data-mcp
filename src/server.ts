import packageInfo from '../package.json' with { type: 'json' }
import { coverage, detail, relationships, search } from './query.ts'
import { verifyCatalog } from './storage.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

const recordKey = {
  type: z.string().min(1).describe('Record type, such as build, item, or lua-function'),
  id: z.string().min(1).describe('Source identifier as a string')
}

const page = {
  limit: z.number().int().min(1).max(100).optional().describe('Page size, default 20'),
  cursor: z.string().min(1).optional().describe('Next cursor from the same query')
}

const types = z.array(recordKey.type).min(1).optional().describe('Restrict to these record types')
const nonnegativeInteger = z.number().int().nonnegative().optional()
const readOnly = { readOnlyHint: true, openWorldHint: false }

function toolResult(data: object): CallToolResult {
  return { structuredContent: { ...data }, content: [{ type: 'text', text: JSON.stringify(data) }] }
}

export async function serve(path: string): Promise<void> {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    verifyCatalog(db)
  } catch (cause) {
    db.close()
    throw new Error(
      `Cannot serve ${path}. Select a build 12340 catalog or recreate it with wotlk-data-mcp import.`,
      { cause }
    )
  }
  const server = new McpServer({ name: packageInfo.name, version: packageInfo.version })

  server.registerTool(
    'search',
    {
      description: 'Search World of Warcraft 3.3.5a build 12340 records in the local catalog.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        query: z.string().optional().describe('English name, documented symbol, or source ID'),
        types,
        filters: z
          .strictObject({
            quality: nonnegativeInteger,
            armorSubclass: nonnegativeInteger,
            minRequiredLevel: nonnegativeInteger,
            maxRequiredLevel: nonnegativeInteger,
            minItemLevel: nonnegativeInteger,
            maxItemLevel: nonnegativeInteger,
            subsystem: z.string().min(1).optional().describe('Offset subsystem')
          })
          .optional(),
        ...page
      })
    },
    (args): CallToolResult => toolResult(search(db, args))
  )

  server.registerTool(
    'get_record',
    {
      description: 'Read a record by type and source ID, including its source and locator.',
      annotations: readOnly,
      inputSchema: z.strictObject(recordKey)
    },
    (args): CallToolResult => toolResult(detail(db, args))
  )

  server.registerTool(
    'get_relationships',
    {
      description: 'Page through a record’s links and see which related records are available.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
        relation: z.string().min(1).optional(),
        ...page
      })
    },
    (args): CallToolResult => toolResult(relationships(db, args))
  )

  server.registerTool(
    'get_coverage',
    {
      description: 'Check which datasets are installed and which inputs are missing.',
      annotations: readOnly,
      inputSchema: z.strictObject({ types, includeSources: z.boolean().optional() })
    },
    (args): CallToolResult => toolResult(coverage(db, args))
  )

  Object.assign(server.server, {
    onerror(error: Error): void {
      process.stderr.write(`${error.message}\n`)
    },
    onclose(): void {
      db.close()
    }
  })
  await server.connect(new StdioServerTransport())
}

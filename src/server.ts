import packageInfo from '../package.json' with { type: 'json' }
import { readLessons, readLinks, readMaterials } from './agent-views/lists.ts'
import { readRecord } from './agent-views/records.ts'
import { readSources } from './agent-views/source-overview.ts'
import { catalogProvider } from './catalog-provider.ts'
import { coverage, search } from './query.ts'
import { acquisitionMethods } from './services.ts'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

import type { CallToolResult } from '@modelcontextprotocol/server'
import type { DatabaseSync } from 'node:sqlite'

const recordKey = {
  type: z.string().min(1).describe('E.g. item, npc, quest, spell, lua-function'),
  id: z.string().min(1).describe('Source ID')
}

const page = {
  limit: z.number().int().min(1).max(100).optional().describe('Default 20. Use 1 for one example.'),
  cursor: z.string().min(1).optional().describe('nextCursor with unchanged filters')
}

const types = z.array(recordKey.type).min(1).optional()
const coverageMode = z.enum(['compact', 'full']).optional()
const nonnegativeInteger = z.number().int().nonnegative().optional()
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }

function toolResult(data: object): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] }
}

export function serve(path: string | (() => Promise<string>)): void {
  const getDb = catalogProvider(path)
  serveStdio(() => createServer(getDb), {
    onerror(error): void {
      process.stderr.write(`${error.message}\n`)
    }
  })
}

function createServer(getDb: () => Promise<DatabaseSync>): McpServer {
  const server = new McpServer(
    { name: packageInfo.name, version: packageInfo.version },
    {
      instructions:
        'Wrath 3.3.5a build 12340. Prefer typed exact names. Check ranks, hands, factions and difficulties. For Lua use get_record with lua-function or lua-event and symbol ID. Unknown does not imply absence. Cite source and locator. Use DBC row locators.'
    }
  )

  server.registerTool(
    'search',
    {
      description:
        'Find names, symbols or IDs. Specify types and match=exact for known names, spellRank for ranks. Crafted gear includes recipes.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        query: z.string().optional().describe('English name, documented symbol, or source ID'),
        types,
        match: z.enum(['contains', 'exact', 'prefix']).optional().describe('Default: contains.'),
        coverage: coverageMode,
        filters: z
          .strictObject({
            quality: nonnegativeInteger,
            armorSubclass: nonnegativeInteger,
            inventoryType: nonnegativeInteger.describe('Equipment slot ID, e.g. 8 for feet'),
            acquisitionMethod: z.enum(acquisitionMethods).optional(),
            minRequiredLevel: nonnegativeInteger,
            maxRequiredLevel: nonnegativeInteger,
            minItemLevel: nonnegativeInteger,
            maxItemLevel: nonnegativeInteger,
            spellRank: z.int().positive().optional().describe('Numeric spell rank'),
            subsystem: z.string().min(1).optional().describe('Offset subsystem')
          })
          .optional(),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(search(await getDb(), args))
  )

  server.registerTool(
    'get_record',
    {
      description: 'Read a known ID with source and locator.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        view: z
          .enum(['compact', 'facts', 'full'])
          .optional()
          .describe('Default compact. Facts adds gameplay or Lua signature. Full adds raw fields.'),
        coverage: coverageMode
      })
    },
    async (args): Promise<CallToolResult> => toolResult(readRecord(await getDb(), args))
  )

  server.registerTool(
    'get_relationships',
    {
      description:
        'Use summary for counts. Detail for evidence. NPC stock outgoing sells, quest NPCs incoming starts/ends, ingredients outgoing reagent with detail.count.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
        relation: z.string().min(1).optional().describe('Relation from the summary, e.g. sells.'),
        view: z
          .enum(['summary', 'detail', 'list'])
          .optional()
          .describe('Default detail. List for linked names and IDs. Summary has no paging.'),
        coverage: coverageMode,
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(readLinks(await getDb(), args))
  )

  server.registerTool(
    'get_coverage',
    {
      description: 'Scope with types. Full lists gaps. Page revisions with includeSources.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        types,
        coverage: coverageMode,
        includeSources: z.boolean().optional(),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(coverage(await getDb(), args))
  )

  server.registerTool(
    'get_item_sources',
    {
      description:
        'Select vendor for prices and locations, craft for spells, quest for rewards, loot for drops. Method all lists loot first and may take many calls. Label estimated coordinates.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('Item ID'),
        method: z
          .enum([...acquisitionMethods, 'all', 'overview'])
          .optional()
          .describe('Default loot. Use overview for one example per method without paging.'),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(readSources(await getDb(), args))
  )

  server.registerTool(
    'get_crafting_materials',
    {
      description:
        'Plan a finished item quantity with recipes, yields and a shopping list. An incomplete plan reports blockers. For item-use conversions, use get_item_sources.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('Finished item ID as a string, not a spell ID'),
        view: z
          .enum(['shopping', 'detail'])
          .optional()
          .describe('Shopping for totals and recipes. Default detail includes steps.'),
        quantity: z.int().positive().optional().describe('Finished items wanted, default 1'),
        recipeChoices: z
          .record(z.string().min(1), z.string().min(1))
          .optional()
          .describe('Output item ID to chosen crafting spell ID'),
        buyItemIds: z.array(z.string().min(1)).optional().describe('Intermediates to buy as-is')
      })
    },
    async (args): Promise<CallToolResult> => toolResult(readMaterials(await getDb(), args))
  )

  server.registerTool(
    'get_trainer_spells',
    {
      description: 'Filter NPC lessons by query when known. Empty means unknown.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('NPC ID'),
        view: z
          .enum(['list', 'detail'])
          .optional()
          .describe('List names and ranks or default detail with requirements.'),
        query: z.string().min(1).optional().describe('Spell name or ID'),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(readLessons(await getDb(), args))
  )

  return server
}

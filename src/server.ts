import packageInfo from '../package.json' with { type: 'json' }
import { craftingMaterials } from './crafting.ts'
import { npcFacts } from './gameplay-location.ts'
import { spellFacts } from './gameplay-spell.ts'
import { coverage, detail, relationships, search } from './query.ts'
import { rewardFacts } from './rewards.ts'
import { itemSources, trainerSpells } from './services.ts'
import { verifyCatalog } from './storage.ts'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

import type { CallToolResult } from '@modelcontextprotocol/server'

const recordKey = {
  type: z.string().min(1).describe('Record type, e.g. item, npc, quest, spell or lua-function'),
  id: z.string().min(1).describe('Source ID as a string')
}

const page = {
  limit: z.number().int().min(1).max(100).optional().describe('Page size, default 20'),
  cursor: z.string().min(1).optional().describe('nextCursor with unchanged filters')
}

const types = z.array(recordKey.type).min(1).optional()
const coverageMode = z.enum(['compact', 'full']).optional()
const nonnegativeInteger = z.number().int().nonnegative().optional()
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }

function toolResult(data: object): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] }
}

function openCatalog(path: string): DatabaseSync {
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
  process.once('exit', () => db.close())
  return db
}

export function serve(path: string | (() => Promise<string>)): void {
  const catalog = typeof path === 'string' ? openCatalog(path) : path
  let pending: Promise<DatabaseSync> | undefined

  function getDb(): Promise<DatabaseSync> {
    return (pending ??=
      typeof catalog === 'function'
        ? catalog()
            .then(openCatalog)
            .catch((error: unknown) => {
              pending = undefined
              throw error
            })
        : Promise.resolve(catalog))
  }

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
        'Offline Wrath 3.3.5a build 12340. Use typed exact search for whole names. For Lua, use get_record with type="lua-function" or "lua-event", the symbol as id, and view="full". Scope get_coverage with types. Check same-name ranks, hands, factions and difficulties. Unknown is not absence. Cite source and locator, not a DBC ID as its row.'
    }
  )

  server.registerTool(
    'search',
    {
      description:
        'Find names, symbols or IDs. Gear filters include acquisition method; craft results include creating spells. Use spellRank to filter spell ranks.',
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
            acquisitionMethod: z.enum(['loot', 'vendor', 'craft', 'quest']).optional(),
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
      description:
        'Read a typed ID. Compact gives summary and provenance. Full adds raw fields, source revision and gameplay facts.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        view: z.enum(['compact', 'full']).optional().describe('Default: compact.'),
        coverage: coverageMode
      })
    },
    async (args): Promise<CallToolResult> => {
      const db = await getDb()
      if (args.view !== 'full') {
        return toolResult(detail(db, { ...args, view: 'compact' }))
      }
      const data = detail(db, { ...args, view: 'full' })
      const { record } = data
      if (!record) {
        return toolResult(data)
      }
      const gameplay = rewardFacts(db, record) ?? npcFacts(db, record) ?? spellFacts(db, record)
      return toolResult(gameplay ? { ...data, record: { ...record, gameplay } } : data)
    }
  )

  server.registerTool(
    'get_relationships',
    {
      description:
        'Read links with evidence or discover relation names with summary. NPC stock: outgoing sells. Quest NPCs: incoming starts or ends. Recipe ingredients: outgoing reagent, with quantity in detail.count.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
        relation: z.string().min(1).optional().describe('Relation from the summary, e.g. sells.'),
        view: z
          .enum(['summary', 'detail'])
          .optional()
          .describe('Default: detail. Only detail accepts paging.'),
        coverage: coverageMode,
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(relationships(await getDb(), args))
  )

  server.registerTool(
    'get_coverage',
    {
      description:
        'Count catalog domains or check specific types. Full lists types and gaps. includeSources enables paging through source revisions and import status.',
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
        'Find item acquisition evidence. Use vendor for prices and seller locations, craft for creating spells, quest for rewards, loot for drops and difficulties, or all. Label estimated coordinates.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('Item ID as a string'),
        method: z
          .enum(['loot', 'vendor', 'craft', 'quest', 'all'])
          .optional()
          .describe('Default: loot.'),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(itemSources(await getDb(), args))
  )

  server.registerTool(
    'get_crafting_materials',
    {
      description:
        'Plan a finished item quantity with recipes, yields and a shopping list. An incomplete plan reports blockers. For item-use conversions, use get_item_sources.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('Finished item ID as a string, not a spell ID'),
        quantity: z.int().positive().optional().describe('Finished items wanted, default 1'),
        recipeChoices: z
          .record(z.string().min(1), z.string().min(1))
          .optional()
          .describe('Output item ID to chosen crafting spell ID'),
        buyItemIds: z.array(z.string().min(1)).optional().describe('Intermediates to buy as-is')
      })
    },
    async (args): Promise<CallToolResult> => toolResult(craftingMaterials(await getDb(), args))
  )

  server.registerTool(
    'get_trainer_spells',
    {
      description:
        'Find NPC trainer lessons with spell IDs, ranks and evidence. Filter by spell name. An empty match leaves the lesson unknown.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('NPC (creature) ID as a string'),
        query: z.string().min(1).optional().describe('Filter lessons by spell name'),
        ...page
      })
    },
    async (args): Promise<CallToolResult> => toolResult(trainerSpells(await getDb(), args))
  )

  return server
}

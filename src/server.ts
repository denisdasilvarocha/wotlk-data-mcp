import packageInfo from '../package.json' with { type: 'json' }
import { craftingMaterials } from './crafting.ts'
import { npcFacts } from './gameplay-location.ts'
import { spellFacts } from './gameplay-spell.ts'
import { coverage, detail, relationships, search } from './query.ts'
import { rewardFacts } from './rewards.ts'
import { itemSources, trainerSpells } from './services.ts'
import { verifyCatalog } from './storage.ts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

const recordKey = {
  type: z
    .string()
    .min(1)
    .describe(
      'Catalog type, e.g. npc, game-object, item, quest or spell. Use get_coverage with coverage="full" for the type list.'
    ),
  id: z.string().min(1).describe('Source ID as a string, e.g. "783". Supply the type separately.')
}

const page = {
  limit: z.number().int().min(1).max(100).optional().describe('Page size, default 20'),
  cursor: z.string().min(1).optional().describe('Next cursor from the same query')
}

const types = z.array(recordKey.type).min(1).optional().describe('Restrict to these record types')
const coverageMode = z
  .enum(['compact', 'full'])
  .optional()
  .describe('Compact gives statuses or counts. Full includes source gaps.')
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
  const server = new McpServer(
    { name: packageInfo.name, version: packageInfo.version },
    {
      instructions:
        'Offline Wrath 3.3.5a, build 12340. For a known ID use get_record with its type and string ID. Lua function and event names are IDs; use view="full" for their documentation. For a whole name use search with types and match="exact". Check same-name ranks, hands, factions and difficulties. Discover relation names with get_relationships view="summary" before filtering. No match does not prove absence. Cite source and locator; a record ID is not a DBC row number. Follow nextCursor with the original filters.'
    }
  )

  server.registerTool(
    'search',
    {
      description:
        'Find names and IDs, or list items by slot and acquisition method without a name. Use typed exact match for whole names. Craft-filtered items include their creating spells. Spell names may have NPC variants; use spellRank and check the rank label.',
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
    (args): CallToolResult =>
      toolResult(search(db, { ...args, coverage: args.coverage ?? 'compact' }))
  )

  server.registerTool(
    'get_record',
    {
      description:
        'Read a typed ID. Compact returns name, summary, source and locator. Full adds raw fields, revision and gameplay facts such as reputation, spawn locations and spell durations.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        view: z.enum(['compact', 'full']).optional().describe('Default: compact.'),
        coverage: coverageMode
      })
    },
    (args): CallToolResult => {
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
        'Summary counts links by direction, relation and related type. Detail returns evidence. For NPC stock use outgoing sells; for quest givers and recipients use incoming starts and ends. A crafting spell has outgoing reagent links with item in record.name and quantity in detail.count.',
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
    (args): CallToolResult => toolResult(relationships(db, args))
  )

  server.registerTool(
    'get_coverage',
    {
      description:
        'Count coverage by status, or pass types to check specific domains. Use full for the type list and gaps. includeSources returns a page of revisions, checksums and import status.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        types,
        coverage: coverageMode,
        includeSources: z.boolean().optional(),
        ...page
      })
    },
    (args): CallToolResult => toolResult(coverage(db, args))
  )

  server.registerTool(
    'get_item_sources',
    {
      description:
        'Find item acquisition evidence. Use vendor for sellers, locations and costs; craft for creating spells; quest for rewards; loot for drops, chest spawns and difficulty evidence. Use all for every method. Label estimated coordinates. Unknown is not proof of absence.',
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
    (args): CallToolResult => toolResult(itemSources(db, args))
  )

  server.registerTool(
    'get_crafting_materials',
    {
      description:
        'Plan a finished item quantity using profession recipes. Returns steps, yields and a combined shopping list. An incomplete plan reports blockers, not guessed totals. Choose a recipe or buy an intermediate. For item-use conversions inspect get_item_sources instead.',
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
    (args): CallToolResult => toolResult(craftingMaterials(db, args))
  )

  server.registerTool(
    'get_trainer_spells',
    {
      description:
        'List lessons for one NPC with spell IDs, ranks and evidence. Filter by spell name with query. An empty match leaves the lesson unknown; missing-entity means the NPC is absent from this catalog.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        id: recordKey.id.describe('NPC (creature) ID as a string'),
        query: z.string().min(1).optional().describe('Filter lessons by spell name'),
        ...page
      })
    },
    (args): CallToolResult => toolResult(trainerSpells(db, args))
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

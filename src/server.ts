import packageInfo from '../package.json' with { type: 'json' }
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
      'Catalog type, e.g. npc (creature), game-object, item, quest, spell, achievement or item-set. Use get_coverage to list types.'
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
  .describe(
    'Compact gives a short coverage summary. Full lists the applicable domains and source gaps.'
  )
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
        'Offline reference for original Wrath 3.3.5a, build 12340. For a known ID call get_record with its type and string ID. For a full English name use search with types and match="exact". Same-name records can differ by rank, faction, hand or raid difficulty. Use get_item_sources for drops and chests, get_trainer_spells for lessons, and outgoing sells links for vendor stock. In get_record, gameplay contains derived values when available. Cite source and locator for disagreements. Continue with nextCursor and the original arguments for complete results. An unknown relationship leaves the question open.'
    }
  )

  server.registerTool(
    'search',
    {
      description:
        'Search English names, symbols or source IDs. For a complete name pass its types and match="exact" for an indexed lookup. Default contains search also finds prefixes and substrings. Inspect all same-name hits for rank, faction or difficulty.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        query: z.string().optional().describe('English name, documented symbol, or source ID'),
        types,
        match: z
          .enum(['contains', 'exact'])
          .optional()
          .describe('Use exact for a known full name; contains for partial names (default).'),
        coverage: coverageMode,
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
    (args): CallToolResult =>
      toolResult(search(db, { ...args, coverage: args.coverage ?? 'compact' }))
  )

  server.registerTool(
    'get_record',
    {
      description:
        'Read a typed ID with raw fields, source revision and locator. Gameplay details include quest reputation, item-set pieces and equipment slots, achievement criteria, NPC spawn coordinates, or spell effect durations. Use type npc for a creature.',
      annotations: readOnly,
      inputSchema: z.strictObject({ ...recordKey, coverage: coverageMode })
    },
    (args): CallToolResult => {
      const data = detail(db, args)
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
        'Read incoming or outgoing evidence links. For direct vendor stock use npc, outgoing, relation="sells". For quest endpoints inspect incoming links. Omit relation to discover links. Continue with nextCursor and the same filters. Empty links with unknown status do not establish absence.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        ...recordKey,
        direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
        relation: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Catalog relation name, e.g. sells, choice-reward or difficulty-variant. Returned links give the direction and the related record.'
          ),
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
        'List installed record types, missing inputs and partial coverage. Pass types to focus the inventory. Add includeSources for pinned revisions, checksums and import status. Check suggested spellings for an unrecognized type.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        types,
        coverage: coverageMode,
        includeSources: z.boolean().optional()
      })
    },
    (args): CallToolResult => toolResult(coverage(db, args))
  )

  server.registerTool(
    'get_item_sources',
    {
      description:
        'Trace an item through direct and referenced loot tables to its sources. Boss drops include the difficulty-specific owner and base NPC when linked. Chest sources identify the game object. Use get_relationships for other acquisition methods such as quest rewards or vendor stock.',
      annotations: readOnly,
      inputSchema: z.strictObject({ id: recordKey.id.describe('Item ID as a string'), ...page })
    },
    (args): CallToolResult => toolResult(itemSources(db, args))
  )

  server.registerTool(
    'get_trainer_spells',
    {
      description:
        'List the spells taught by one NPC from its trainer assignments and lessons. Supply query to filter by spell name. Results identify spell IDs, ranks and lesson evidence. Follow nextCursor for all ranks.',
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

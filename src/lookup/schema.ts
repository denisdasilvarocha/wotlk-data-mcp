import { acquisitionMethods } from '../services.ts'
import { z } from 'zod'

const text = z.string().min(1)
const number = z.int().nonnegative().optional()
function itemOnly(values = ''): z.ZodOptional<z.ZodInt> {
  return number.describe(`Item search only${values}`)
}
const filters = z.strictObject({
  quality: itemOnly(': 0 poor, 1 normal, 2 uncommon, 3 rare, 4 epic, 5 legendary, 7 heirloom'),
  armorSubclass: itemOnly(': 1 cloth, 2 leather, 3 mail, 4 plate, 6 shield'),
  inventoryType: itemOnly(': equip slot, e.g. 1 head, 5 chest, 7 legs, 13 one-hand, 17 two-hand'),
  acquisitionMethod: z.enum(acquisitionMethods).optional().describe('Item search only'),
  minRequiredLevel: itemOnly(),
  maxRequiredLevel: itemOnly(),
  minItemLevel: itemOnly(),
  maxItemLevel: itemOnly(),
  spellRank: z.int().positive().optional().describe('Spell search only'),
  subsystem: text
    .optional()
    .describe(
      'Offset search only: caches, client-db, lua, movement-world, network, objects, spells, system-globals, ui-game, ui-widgets, units-players, warden'
    )
})

const request = z.strictObject({
  op: z.enum(['search', 'record', 'links', 'coverage', 'sources', 'materials', 'lessons']),
  type: text.optional().describe('Record type for record and links, e.g. item, spell, npc, quest'),
  id: text
    .optional()
    .describe(
      'Game ID as a string: item entry, spell ID, NPC entry, quest ID. From search results'
    ),
  types: z
    .array(text)
    .min(1)
    .max(1024)
    .optional()
    .describe('Search or coverage: restrict to record types, e.g. ["item"]'),
  query: z.string().optional().describe('Search: name text. Lessons: spell name filter'),
  match: z.enum(['contains', 'exact', 'prefix']).optional(),
  filters: filters.optional().describe('Search filters; item, spell and offset filters cannot mix'),
  fields: z
    .array(text)
    .min(1)
    .max(32)
    .optional()
    .describe('Brief search/record keys, e.g. id,name,rank,effects,itemLevel,signature'),
  view: z
    .enum(['brief', 'detail', 'compact', 'facts', 'full', 'list', 'summary', 'shopping'])
    .optional()
    .describe(
      'Default brief. search: detail. record: compact, facts, full. links: compact, detail, list, summary. sources: compact, detail. materials: shopping, detail. lessons: list, detail'
    ),
  limit: z.int().min(1).max(100).optional().describe('Page size, default 10'),
  cursor: text.optional().describe('nextCursor from the previous page of the same request'),
  coverage: z.enum(['compact', 'full']).optional().describe('full adds per-domain load status'),
  includeSources: z.boolean().optional(),
  direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
  relation: text
    .optional()
    .describe('Links: relation name from view summary, e.g. sells, starts, reagent'),
  method: z
    .enum([...acquisitionMethods, 'all', 'overview'])
    .optional()
    .describe('Sources: acquisition method; overview gives one example per method'),
  quantity: z.int().positive().optional().describe('Materials: number of items to craft'),
  recipeChoices: z
    .record(text, text)
    .optional()
    .describe('Materials: item ID to recipe spell ID when several recipes exist'),
  buyItemIds: z.array(text).optional().describe('Materials: item IDs to buy instead of crafting')
})

export const lookupSchema = z.strictObject({ requests: z.array(request).min(1).max(20) })
export type Request = z.infer<typeof request>

const page = { limit: true, cursor: true } as const
const key = { type: true, id: true } as const

export const searchArgs = request.pick({
  ...page,
  types: true,
  query: true,
  match: true,
  filters: true,
  fields: true,
  coverage: true
})
export const recordArgs = request.pick({ ...key, fields: true, coverage: true }).required(key)
export const linkArgs = request
  .pick({ ...page, ...key, direction: true, relation: true, coverage: true })
  .required(key)
export const coverageArgs = request.pick({
  ...page,
  types: true,
  coverage: true,
  includeSources: true
})
export const sourceArgs = request.pick({ ...page, id: true, method: true }).required({ id: true })
export const materialArgs = request
  .pick({ id: true, quantity: true, recipeChoices: true, buyItemIds: true })
  .required({ id: true })
export const lessonArgs = request.pick({ ...page, id: true, query: true }).required({ id: true })

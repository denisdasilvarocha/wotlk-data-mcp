import { acquisitionMethods } from '../services.ts'
import { z } from 'zod'

const text = z.string().min(1)
const number = z.int().nonnegative().optional()
const filters = z.strictObject({
  quality: number,
  armorSubclass: number,
  inventoryType: number,
  acquisitionMethod: z.enum(acquisitionMethods).optional(),
  minRequiredLevel: number,
  maxRequiredLevel: number,
  minItemLevel: number,
  maxItemLevel: number,
  spellRank: z.int().positive().optional(),
  subsystem: text.optional()
})

const request = z.strictObject({
  op: z.enum(['search', 'record', 'links', 'coverage', 'sources', 'materials', 'lessons']),
  type: text.optional(),
  id: text.optional(),
  types: z.array(text).min(1).max(1024).optional(),
  query: z.string().optional(),
  match: z.enum(['contains', 'exact', 'prefix']).optional(),
  filters: filters.optional(),
  fields: z
    .array(text)
    .min(1)
    .max(32)
    .optional()
    .describe('Brief search/record keys, e.g. id,name,rank,effects,itemLevel,signature'),
  view: z
    .enum(['brief', 'detail', 'compact', 'facts', 'full', 'list', 'summary', 'shopping'])
    .optional(),
  limit: z.int().min(1).max(100).optional(),
  cursor: text.optional(),
  coverage: z.enum(['compact', 'full']).optional(),
  includeSources: z.boolean().optional(),
  direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
  relation: text.optional(),
  method: z.enum([...acquisitionMethods, 'all', 'overview']).optional(),
  quantity: z.int().positive().optional(),
  recipeChoices: z.record(text, text).optional().describe('Item ID to spell ID'),
  buyItemIds: z.array(text).optional()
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

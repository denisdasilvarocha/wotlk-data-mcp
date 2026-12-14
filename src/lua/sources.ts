import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'

import type { Source } from '../catalog-types.ts'

const milkywayRevision = '7d240972523b4a326409d26b86d30c9bd6cd0a7b'
const milkywayUrl = `https://github.com/suprsokr/milkyway-codex-mcp/blob/${milkywayRevision}/src/data`
const valueSchema = z.object({ name: z.string(), type: z.string(), description: z.string() })
const parameterSchema = valueSchema.extend({ optional: z.boolean() })
const callSchema = z.object({
  name: z.string(),
  signature: z.string(),
  description: z.string(),
  parameters: z.array(parameterSchema),
  returns: z.array(valueSchema)
})
const functionSchema = callSchema.extend({
  name: z.string().regex(/^\w+$/),
  category: z.string(),
  subcategory: z.string(),
  protected: z.boolean(),
  hwEvent: z.boolean(),
  documentationUrl: z.string()
})
const eventSchema = z.object({
  name: z.string(),
  category: z.string(),
  description: z.string(),
  parameters: z.array(parameterSchema),
  documentationUrl: z.string()
})
const widgetSchema = z.object({
  name: z.string(),
  category: z.string(),
  description: z.string(),
  inherits: z.array(z.string()),
  methods: z.array(callSchema),
  inheritedMethods: z.array(callSchema),
  scriptHandlers: z.array(callSchema.omit({ returns: true }))
})

export const functionPin = {
  schema: z.array(functionSchema),
  file: 'api-functions.json',
  id: 'milkyway-lua-functions',
  sha256: '4c515928e77b81d1ff8182566c779b9f5d50a0c94e30eeb77a96f6413c61e731',
  purpose: 'Documented Lua function signatures, parameters, and returns',
  types: ['lua-function']
}
export const eventPin = {
  schema: z.array(eventSchema),
  file: 'events.json',
  id: 'milkyway-lua-events',
  sha256: 'b83d5fb7b2364f08f0c1220f5c851f8ce57bf82c38ac97de4a2a3038494f204d',
  purpose: 'Documented Lua events and payloads',
  types: ['lua-event']
}
export const widgetPin = {
  schema: z.array(widgetSchema),
  file: 'widgets.json',
  id: 'milkyway-lua-widgets',
  sha256: '37ded46dc0154dbd8d54c7059caecb13d829cfcedbbfcd20ba35e35d027286dd',
  purpose: 'Documented widget types, inheritance, and Lua methods',
  types: ['lua-widget', 'lua-method']
}

export type Call = z.infer<typeof callSchema>
export type Widget = z.infer<typeof widgetSchema>

type Pin<T> = Pick<Source, 'id' | 'sha256' | 'purpose' | 'types'> & {
  file: string
  schema: z.ZodType<T[]>
}

export function readPinned<T>(directory: string, pin: Pin<T>): { rows: T[]; source: Source } {
  const path = join(directory, pin.file)
  const input = `${milkywayUrl}/${pin.file}`
  let content: Buffer
  try {
    content = readFileSync(path)
  } catch (cause) {
    throw new Error(`Cannot read ${path}. Copy the pinned file from ${input}.`, { cause })
  }
  const sha256 = createHash('sha256').update(content).digest('hex')
  if (sha256 !== pin.sha256) {
    throw new Error(
      `Invalid SHA-256 for ${path} (got ${sha256}, expected ${pin.sha256}). Copy the unmodified file from ${input}.`
    )
  }
  const rows = pin.schema.parse(JSON.parse(content.toString('utf8')))
  return {
    rows,
    source: {
      id: pin.id,
      revision: milkywayRevision,
      build: 12340,
      input,
      sha256,
      redistribution: 'unverified',
      purpose: pin.purpose,
      status: 'loaded',
      rows: rows.length,
      types: pin.types
    }
  }
}

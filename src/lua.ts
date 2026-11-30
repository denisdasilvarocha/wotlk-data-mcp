import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'

import type { CatalogWriter, Source } from './catalog-types.ts'

const milkywayRevision = '7d240972523b4a326409d26b86d30c9bd6cd0a7b'
const frameXmlRevision = '9640af74c40affd56fd46d6815917f96fc5c9540'
const milkywayUrl = `https://github.com/suprsokr/milkyway-codex-mcp/blob/${milkywayRevision}/src/data`
const frameXmlUrl = `https://github.com/Gethe/wow-ui-source/blob/${frameXmlRevision}/FrameXML`
const containerFrameUrl = `${frameXmlUrl}/ContainerFrame.lua`
const unitFrameUrl = `${frameXmlUrl}/UnitFrame.lua`
const functionPin = {
  file: 'api-functions.json',
  id: 'milkyway-lua-functions',
  sha256: '4c515928e77b81d1ff8182566c779b9f5d50a0c94e30eeb77a96f6413c61e731',
  purpose: 'Documented Lua function signatures, parameters, and returns',
  types: ['lua-function']
}
const eventPin = {
  file: 'events.json',
  id: 'milkyway-lua-events',
  sha256: 'b83d5fb7b2364f08f0c1220f5c851f8ce57bf82c38ac97de4a2a3038494f204d',
  purpose: 'Documented Lua events and payloads',
  types: ['lua-event']
}
const widgetPin = {
  file: 'widgets.json',
  id: 'milkyway-lua-widgets',
  sha256: '37ded46dc0154dbd8d54c7059caecb13d829cfcedbbfcd20ba35e35d027286dd',
  purpose: 'Documented widget types, inheritance, and Lua methods',
  types: ['lua-widget', 'lua-method']
}
const containerFrameSource = 'framexml-container-frame'
const unitFrameSource = 'framexml-unit-frame'

interface ClaimEvidence {
  source: string
  locator: string
  url?: string
  claim: string
  returnPositions?: number[]
}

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
type Value = z.infer<typeof valueSchema>
type Parameter = z.infer<typeof parameterSchema>
type Call = z.infer<typeof callSchema>
type GlobalFunction = z.infer<typeof functionSchema>
type Event = z.infer<typeof eventSchema>
type Widget = z.infer<typeof widgetSchema>

const widgetMethodPattern = /\b(\w+):(\w+)\(/

function readPinned<T>(
  directory: string,
  pin: typeof functionPin,
  schema: z.ZodType<T[]>
): { rows: T[]; source: Source } {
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
  const rows = schema.parse(JSON.parse(content.toString('utf8')))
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

function documentation(values: Value[]): 'documented' | 'unknown' {
  return values.length ? 'documented' : 'unknown'
}

function parametersInSignature(
  signature: string,
  id: string,
  parameters: Parameter[]
): (Parameter & { optionalEvidence?: string })[] {
  const args = [...signature.matchAll(new RegExp(`\\b${id}\\(([^()]*)\\)`, 'g'))]
  const [call] = args
  const syntax = call?.[1]
  if (args.length !== 1 || !syntax?.includes('[') || /\bor\b/.test(syntax)) {
    return parameters
  }
  const optional = new Set<string>()
  let depth = 0
  for (const token of syntax.match(/\[|\]|[A-Za-z_]\w*|\.\.\./g) ?? []) {
    if (token === '[') {
      depth++
    } else if (token === ']') {
      depth--
    } else if (depth > 0) {
      optional.add(token)
    }
  }
  return parameters.map((parameter) =>
    !parameter.optional && optional.has(parameter.name)
      ? { ...parameter, optional: true, optionalEvidence: 'brackets in the documented signature' }
      : parameter
  )
}

function callDetail(call: Call, id: string): Record<string, unknown> {
  return {
    description: call.description,
    signature: call.signature,
    parameters: parametersInSignature(call.signature, id, call.parameters),
    returns: call.returns,
    documentation: {
      parameters: documentation(call.parameters),
      returns: documentation(call.returns)
    }
  }
}

function writeFunctions(functions: GlobalFunction[], writer: CatalogWriter): void {
  for (const [index, call] of functions.entries()) {
    const locator = `/${index}`
    const detail = {
      ...callDetail(call, call.name),
      protected: call.protected,
      hwEvent: call.hwEvent,
      documentationUrl: call.documentationUrl
    }
    const itemInfo = call.name === 'GetItemInfo'
    const evidence: ClaimEvidence[] = itemInfo
      ? [
          {
            source: functionPin.id,
            locator: `${locator}/signature`,
            claim: 'The signature documents three alternative one-argument forms.'
          },
          {
            source: containerFrameSource,
            locator: 'L661',
            url: `${containerFrameUrl}#L661`,
            claim: 'A call supplies an item link and uses the third return as item quality.',
            returnPositions: [3]
          },
          {
            source: containerFrameSource,
            locator: 'L686',
            url: `${containerFrameUrl}#L686`,
            claim:
              'A call supplies an item link and uses the first and third returns as item name and quality.',
            returnPositions: [1, 3]
          }
        ]
      : []
    writer.record({
      type: 'lua-function',
      id: call.name,
      name: call.name,
      source: functionPin.id,
      locator,
      summary: { category: call.category, subcategory: call.subcategory },
      detail: itemInfo
        ? { ...detail, argumentAlternatives: [['itemID'], ['itemName'], ['itemLink']], evidence }
        : detail
    })
  }
}

function writeEvents(events: Event[], writer: CatalogWriter): void {
  for (const [index, event] of events.entries()) {
    const evidence: ClaimEvidence[] =
      event.name === 'UNIT_HEALTH'
        ? [
            {
              source: unitFrameSource,
              locator: 'L211-L215',
              url: `${unitFrameUrl}#L211-L215`,
              claim:
                'The unit health bar registers UNIT_HEALTH outside the predicted-health update branch.'
            }
          ]
        : []
    writer.record({
      type: 'lua-event',
      id: event.name,
      name: event.name,
      source: eventPin.id,
      locator: `/${index}`,
      summary: { category: event.category },
      detail: {
        description: event.description,
        payload: event.parameters,
        documentation: { payload: documentation(event.parameters) },
        documentationUrl: event.documentationUrl,
        evidence
      }
    })
  }
}

function ancestors(widget: Widget, widgetsByName: Map<string, Widget>): string[] {
  return widget.inherits.flatMap((name) => {
    const parent = widgetsByName.get(name)
    return parent ? [name, ...ancestors(parent, widgetsByName)] : [name]
  })
}

function writeWidgets(widgets: Widget[], writer: CatalogWriter): void {
  const widgetsByName = new Map(widgets.map((widget) => [widget.name, widget]))
  const declaredSignatures = new Set(
    widgets.flatMap((widget) =>
      widget.methods.map((call) => {
        const [, owner, method] = widgetMethodPattern.exec(call.name) ?? []
        return owner && method ? `${owner}:${method}` : undefined
      })
    )
  )
  for (const [index, widget] of widgets.entries()) {
    const locator = `/${index}`
    writer.record({
      type: 'lua-widget',
      id: widget.name,
      name: widget.name,
      source: widgetPin.id,
      locator,
      summary: { category: widget.category },
      detail: {
        description: widget.description,
        inherits: widget.inherits,
        scriptHandlers: widget.scriptHandlers
      }
    })
    for (const parent of widget.inherits) {
      writer.link({
        fromType: 'lua-widget',
        fromId: widget.name,
        relation: 'inherits',
        toType: 'lua-widget',
        toId: parent,
        source: widgetPin.id,
        detail: { locator: `${locator}/inherits` }
      })
    }
    const parentNames = [...new Set(ancestors(widget, widgetsByName))]
    for (const collection of ['methods', 'inheritedMethods'] as const) {
      const inherited = collection === 'inheritedMethods'
      for (const [methodIndex, call] of widget[collection].entries()) {
        const [, owner, method] = widgetMethodPattern.exec(call.name) ?? []
        if (owner !== widget.name || !method) {
          continue
        }
        const id = `${widget.name}:${method}`
        const declaredOn = inherited
          ? parentNames.filter((parent) => declaredSignatures.has(`${parent}:${method}`))
          : [widget.name]
        const methodLocator = `${locator}/${collection}/${methodIndex}`
        const evidence: ClaimEvidence[] =
          id === 'StatusBar:SetMinMaxValues'
            ? [
                {
                  source: unitFrameSource,
                  locator: 'L263-L272',
                  url: `${unitFrameUrl}#L263-L272`,
                  claim:
                    'The unit health bar passes zero and a maximum derived from UnitHealthMax to SetMinMaxValues.'
                }
              ]
            : []
        writer.record({
          type: 'lua-method',
          id,
          name: id,
          source: widgetPin.id,
          locator: methodLocator,
          summary: { widget: widget.name, method, inherited },
          detail: { ...callDetail(call, id), declaredOn, evidence }
        })
        writer.link({
          fromType: 'lua-widget',
          fromId: widget.name,
          relation: inherited ? 'inherits-method' : 'declares-method',
          toType: 'lua-method',
          toId: id,
          source: widgetPin.id,
          detail: { locator: methodLocator }
        })
        if (inherited) {
          for (const parent of declaredOn) {
            writer.link({
              fromType: 'lua-method',
              fromId: id,
              relation: 'declared-as',
              toType: 'lua-method',
              toId: `${parent}:${method}`,
              source: widgetPin.id,
              detail: { locator: methodLocator }
            })
          }
        }
      }
    }
  }
}

export function importLua(directory: string, writer: CatalogWriter): void {
  const functions = readPinned(directory, functionPin, z.array(functionSchema))
  const events = readPinned(directory, eventPin, z.array(eventSchema))
  const widgets = readPinned(directory, widgetPin, z.array(widgetSchema))
  for (const { source } of [functions, events, widgets]) {
    writer.source(source)
  }
  writer.source({
    id: containerFrameSource,
    revision: frameXmlRevision,
    build: 12340,
    input: containerFrameUrl,
    sha256: '3ffd924449f569cbfc38b5c4af2d5e6f377d94a99c3e7ae97d751fdf8c1ed724',
    redistribution: 'unverified',
    purpose: 'Build-12340 corroboration of GetItemInfo call sites',
    status: 'loaded',
    rows: 2,
    types: ['lua-function']
  })
  writer.source({
    id: unitFrameSource,
    revision: frameXmlRevision,
    build: 12340,
    input: unitFrameUrl,
    sha256: '4b44e519d2a1f5edbbb0c130aa93b408dea2139c8a2be7a64946dda13ce9ddde',
    redistribution: 'unverified',
    purpose: 'Build-12340 corroboration of event registration and widget method use',
    status: 'loaded',
    rows: 2,
    types: ['lua-event', 'lua-method']
  })
  writeFunctions(functions.rows, writer)
  writeEvents(events.rows, writer)
  writeWidgets(widgets.rows, writer)
}

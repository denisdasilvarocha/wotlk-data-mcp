import { callDetail, documentation } from './lua/calls.ts'
import { itemInfoEvidence, unitFrameEvidence, writeFrameSources } from './lua/evidence.ts'
import { readPinned, functionPin, eventPin, widgetPin } from './lua/sources.ts'
import { writeWidgets } from './lua/widgets.ts'

import type { CatalogWriter } from './catalog-types.ts'

export function importLua(directory: string, writer: CatalogWriter): void {
  const functions = readPinned(directory, functionPin)
  const events = readPinned(directory, eventPin)
  const widgets = readPinned(directory, widgetPin)
  for (const { source } of [functions, events, widgets]) {
    writer.source(source)
  }
  writeFrameSources(writer)
  for (const [index, call] of functions.rows.entries()) {
    const locator = `/${index}`
    const detail = {
      ...callDetail(call, call.name),
      protected: call.protected,
      hwEvent: call.hwEvent,
      documentationUrl: call.documentationUrl
    }
    writer.record({
      type: 'lua-function',
      id: call.name,
      name: call.name,
      source: functionPin.id,
      locator,
      summary: { category: call.category, subcategory: call.subcategory },
      detail:
        call.name === 'GetItemInfo'
          ? {
              ...detail,
              argumentAlternatives: [['itemID'], ['itemName'], ['itemLink']],
              evidence: itemInfoEvidence(functionPin.id, locator)
            }
          : detail
    })
  }
  for (const [index, event] of events.rows.entries()) {
    const evidence =
      event.name === 'UNIT_HEALTH'
        ? unitFrameEvidence(
            'L211-L215',
            'The unit health bar registers UNIT_HEALTH outside the predicted-health update branch.'
          )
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
  writeWidgets(widgets.rows, widgetPin.id, writer)
}

import { callDetail } from './calls.ts'
import { unitFrameEvidence } from './evidence.ts'

import type { CatalogWriter } from '../catalog-types.ts'
import type { Widget } from './sources.ts'

const widgetMethodPattern = /\b(\w+):(\w+)(?=\()/

type Relation = 'inherits' | 'inherits-method' | 'declares-method' | 'declared-as'

function ancestors(widget: Widget, widgetsByName: Map<string, Widget>): string[] {
  return widget.inherits.flatMap((name) => {
    const parent = widgetsByName.get(name)
    return parent ? [name, ...ancestors(parent, widgetsByName)] : [name]
  })
}

export function writeWidgets(widgets: Widget[], source: string, writer: CatalogWriter): void {
  function link(fromId: string, relation: Relation, toId: string, locator: string): void {
    writer.link({
      fromType: relation === 'declared-as' ? 'lua-method' : 'lua-widget',
      fromId,
      relation,
      toType: relation === 'inherits' ? 'lua-widget' : 'lua-method',
      toId,
      source,
      detail: { locator }
    })
  }

  const widgetsByName = new Map(widgets.map((widget) => [widget.name, widget]))
  const declaredSignatures = new Set(
    widgets.flatMap(({ methods }) => methods.map(({ name }) => widgetMethodPattern.exec(name)?.[0]))
  )
  for (const [index, widget] of widgets.entries()) {
    const locator = `/${index}`
    writer.record({
      type: 'lua-widget',
      id: widget.name,
      name: widget.name,
      source,
      locator,
      summary: { category: widget.category },
      detail: {
        description: widget.description,
        inherits: widget.inherits,
        scriptHandlers: widget.scriptHandlers
      }
    })
    for (const parent of widget.inherits) {
      link(widget.name, 'inherits', parent, `${locator}/inherits`)
    }
    const parentNames = [...new Set(ancestors(widget, widgetsByName))]
    for (const collection of ['methods', 'inheritedMethods'] as const) {
      const inherited = collection === 'inheritedMethods'
      for (const [methodIndex, call] of widget[collection].entries()) {
        const match = widgetMethodPattern.exec(call.name)
        if (match?.[1] !== widget.name) {
          continue
        }
        const [id, , method] = match
        const declaredOn = inherited
          ? parentNames.filter((parent) => declaredSignatures.has(`${parent}:${method}`))
          : [widget.name]
        const methodLocator = `${locator}/${collection}/${methodIndex}`

        const evidence =
          id === 'StatusBar:SetMinMaxValues'
            ? unitFrameEvidence(
                'L263-L272',
                'The unit health bar passes zero and a maximum derived from UnitHealthMax to SetMinMaxValues.'
              )
            : []
        writer.record({
          type: 'lua-method',
          id,
          name: id,
          source,
          locator: methodLocator,
          summary: { widget: widget.name, method, inherited },
          detail: { ...callDetail(call, id), declaredOn, evidence }
        })
        link(widget.name, inherited ? 'inherits-method' : 'declares-method', id, methodLocator)
        if (inherited) {
          for (const parent of declaredOn) {
            link(id, 'declared-as', `${parent}:${method}`, methodLocator)
          }
        }
      }
    }
  }
}

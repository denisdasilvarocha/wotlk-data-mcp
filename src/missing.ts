import { writeMissingDbcSources } from './dbc.ts'
import { worldTables } from './world-records.ts'

import type { CatalogWriter } from './catalog-types.ts'

const inputs = {
  lua: {
    revision: '7d240972523b4a326409d26b86d30c9bd6cd0a7b',
    input: 'api-functions.json, events.json, widgets.json',
    types: ['lua-function', 'lua-event', 'lua-widget', 'lua-method']
  },
  offsets: {
    revision: 'Windows x86 / build 12340',
    input: 'docs/offsets',
    types: ['offset']
  },
  world: {
    revision: 'TDB335.26091',
    input: 'TDB_full_world_335.26091_2026_09_09.sql',
    types: [...new Set(Object.values(worldTables).flatMap((table) => table.types))].toSorted()
  }
}

export type Inputs = Partial<Record<keyof typeof inputs | 'dbc', string>>

export function writeMissing(writer: CatalogWriter, available: Inputs): void {
  if (!available.dbc) {
    writeMissingDbcSources(writer)
  }
  for (const [option, spec] of Object.entries(inputs)) {
    if (Object.hasOwn(available, option)) {
      continue
    }
    writer.source({
      id: `missing:${option}`,
      revision: spec.revision,
      build: 12340,
      input: spec.input,
      sha256: '',
      redistribution: 'local import',
      purpose: spec.input,
      status: 'missing',
      rows: 0,
      reason: `Supply ${spec.input} to wotlk-data-mcp import --${option} PATH.`,
      types: spec.types
    })
  }
}

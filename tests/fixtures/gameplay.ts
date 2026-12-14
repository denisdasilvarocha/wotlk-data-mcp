import { createWriter } from '../../src/storage.ts'

import type { CatalogWriter, CatalogRecord } from '../../src/catalog-types.ts'
import type { DatabaseSync } from 'node:sqlite'

export function dbc(
  writer: CatalogWriter,
  type: string,
  id: string,
  name: string,
  fields: CatalogRecord['detail']
): CatalogRecord {
  const record = { type, id, name, source: `dbc:${type}`, locator: `${type}#${id}`, detail: fields }
  writer.record(record)
  return record
}

export function npcFixture(db: DatabaseSync): { writer: CatalogWriter; record: CatalogRecord } {
  const writer = createWriter(db)
  const record = {
    type: 'npc',
    id: '1',
    name: 'Test NPC',
    source: 'tdb:creature_template',
    locator: 'creature_template[entry=1]'
  }
  writer.record(record)
  return { writer, record }
}

export function bounds(writer: CatalogWriter, id: string, zone: string, mapId = 0): void {
  dbc(writer, 'world-map-area', id, zone, {
    MapID: mapId,
    AreaID: Number(id),
    LocLeft: 1000,
    LocRight: 0,
    LocTop: 400,
    LocBottom: 0
  })
}

export const position = { id: 1, map: 0, position_x: 100, position_y: 800, position_z: 55 }

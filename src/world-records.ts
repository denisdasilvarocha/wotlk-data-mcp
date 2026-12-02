import { conditions } from './world-tables/conditions.ts'
import {
  creatureAddonTables,
  creatureBehaviorTables,
  creatureTemplate,
  vehicleTables
} from './world-tables/creatures.ts'
import { worldEventTables } from './world-tables/events.ts'
import {
  gameObjectAddon,
  gameObjectOverrideTables,
  gameObjectTemplate
} from './world-tables/game-objects.ts'
import { itemTemplate, professionAndItemTables } from './world-tables/items.ts'
import {
  gameWeather,
  mapTables,
  placementTables,
  spawnPoolTables,
  waypointData
} from './world-tables/locations.ts'
import { lootTables } from './world-tables/loot.ts'
import {
  achievementTables,
  characterExtraTables,
  characterProgressionTables,
  reputationTables
} from './world-tables/progression.ts'
import { questDetailTables, questSourceTables, questTemplate } from './world-tables/quests.ts'
import { npcServiceTables } from './world-tables/services.ts'
import { lootId, present } from './world-tables/shared.ts'
import { spellDefinitionTables, spellRuleTables } from './world-tables/spells.ts'

import type { CatalogWriter } from './catalog-types.ts'
import type { RowEvidence, TableDefinition, WorldRow } from './world-tables/shared.ts'

export type { WorldRow } from './world-tables/shared.ts'

function nameFrom(row: WorldRow, names: string[]): string | undefined {
  for (const column of names) {
    const value = row[column]
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 240)
    }
  }
  return undefined
}

function keyFrom(row: WorldRow, table: string, key: string[]): string {
  return key
    .map((column) => {
      const value = row[column]
      if (value === undefined || value === null) {
        throw new Error(`World table ${table} has no value in key column ${column}`)
      }
      return value
    })
    .join(':')
}

// Preserve the public table enumeration order when composing the domain groups.
const tableDefinitions: Readonly<Record<string, TableDefinition>> = {
  item_template: itemTemplate,
  creature_template: creatureTemplate,
  quest_template: questTemplate,
  gameobject_template: gameObjectTemplate,
  ...placementTables,
  ...questSourceTables,
  ...achievementTables,
  ...npcServiceTables,
  conditions,
  ...worldEventTables,
  ...spawnPoolTables,
  ...reputationTables,
  ...mapTables,
  ...characterProgressionTables,
  ...vehicleTables,
  ...professionAndItemTables,
  ...spellDefinitionTables,
  ...creatureAddonTables,
  ...gameObjectOverrideTables,
  ...questDetailTables,
  waypoint_data: waypointData,
  gameobject_addon: gameObjectAddon,
  game_weather: gameWeather,
  ...creatureBehaviorTables,
  ...characterExtraTables,
  ...spellRuleTables,
  ...lootTables
}

export const worldTables: Readonly<Record<string, { purpose: string; types: string[] }>> =
  tableDefinitions

export function createWorldRowWriter(
  writer: CatalogWriter
): (table: string, row: WorldRow) => void {
  const groups = new Set<string>()

  return function writeWorldRow(table: string, row: WorldRow): void {
    if (!Object.hasOwn(tableDefinitions, table)) {
      return
    }
    const definition = tableDefinitions[table]
    const key = keyFrom(row, table, definition.key)
    const keyFields = definition.key.map((field) => `${field}=${row[field]}`)
    const locator = `${table}[${keyFields.join(',')}]`
    const source = `tdb:${table}`
    const { entity: type } = definition
    const id = type === 'loot-entry' ? lootId(table, key) : key
    const evidence: RowEvidence = {
      table,
      row,
      id,
      link(fromType, fromId, relation, toType, toId, fields) {
        if (present(fromId) && present(toId)) {
          writer.link({
            fromType,
            fromId: String(fromId),
            relation,
            toType,
            toId: String(toId),
            source,
            detail: { locator, ...fields }
          })
        }
      },
      group(groupType, groupId, name, groupLocator) {
        const groupKey = `${groupType}:${groupId}`
        if (groups.has(groupKey)) {
          return false
        }
        groups.add(groupKey)
        writer.record({ type: groupType, id: groupId, name, source, locator: groupLocator })
        return true
      }
    }

    if (type) {
      writer.record({
        type,
        id,
        name: nameFrom(row, definition.names ?? []) ?? `${type} ${id}`,
        source,
        locator,
        summary: definition.summary?.(row),
        detail: row
      })
      for (const [field, target, relation] of definition.refs ?? []) {
        evidence.link(type, id, relation, target, row[field])
      }
    }
    definition.write?.(evidence)
  }
}

import { characterExtraTables, characterProgressionTables } from './world-tables/characters.ts'
import { conditions } from './world-tables/conditions.ts'
import {
  creatureAddonTables,
  creatureBehaviorTables,
  creatureTemplate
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
  placementTables,
  spawnPoolTables,
  waypointData
} from './world-tables/locations.ts'
import { lootTables } from './world-tables/loot.ts'
import { mapTables } from './world-tables/maps.ts'
import { achievementTables, reputationTables } from './world-tables/progression.ts'
import { questDetailTables, questSourceTables, questTemplate } from './world-tables/quests.ts'
import { npcServiceTables } from './world-tables/services.ts'
import { lootId, present } from './world-tables/shared.ts'
import { spellDefinitionTables, spellRuleTables } from './world-tables/spells.ts'
import { vehicleTables } from './world-tables/vehicles.ts'

import type { CatalogWriter } from './catalog-types.ts'
import type { RowEvidence, TableDefinition, WorldRow } from './world-tables/shared.ts'

export type { WorldRow } from './world-tables/shared.ts'

function nameFrom(row: WorldRow, names: string[]): string | undefined {
  for (const column of names) {
    const value = row[column]
    const name = typeof value === 'string' && value.trim()
    if (name) {
      return name.slice(0, 240)
    }
  }
  return undefined
}

function rowIdentity(
  row: WorldRow,
  table: string,
  columns: string[]
): { key: string; locator: string } {
  let key = ''
  let locator = `${table}[`
  for (let i = 0; i < columns.length; i++) {
    const column = columns[i]
    const value = row[column]?.toString()
    if (value === undefined) {
      throw new Error(`World table ${table} has no value in key column ${column}`)
    }
    key += `${i ? ':' : ''}${value}`
    locator += `${i ? ',' : ''}${column}=${value}`
  }
  return { key, locator: `${locator}]` }
}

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
    const { entity: type, key: columns, names, summary, refs, write } = tableDefinitions[table]
    const { key, locator } = rowIdentity(row, table, columns)
    const source = `tdb:${table}`
    const id = type === 'loot-entry' ? lootId(table, key) : key
    if (type) {
      writer.record({
        type,
        id,
        name: (names && nameFrom(row, names)) ?? `${type} ${id}`,
        source,
        locator,
        summary: summary?.(row),
        detail: row
      })
    }
    if (!refs && !write) {
      return
    }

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

    if (type && refs) {
      for (const [field, target, relation] of refs) {
        evidence.link(type, id, relation, target, row[field])
      }
    }
    write?.(evidence)
  }
}

import { parseObject, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { entity, linkEvidence, number, requiredRow, text } from './evidence.ts'
import { objectSpawns } from './object-spawns.ts'

import type { Row } from '../query-primitives.ts'
import type { Entity, Evidence } from './evidence.ts'
import type { DifficultyRecord, ObjectSpawns } from './object-spawns.ts'
import type { DatabaseSync } from 'node:sqlite'

const lootKinds: Readonly<Record<string, string>> = {
  creature_loot_template: 'creature-drop',
  disenchant_loot_template: 'disenchanting',
  fishing_loot_template: 'fishing',
  gameobject_loot_template: 'game-object-loot',
  item_loot_template: 'item-container',
  mail_loot_template: 'mail',
  milling_loot_template: 'milling',
  pickpocketing_loot_template: 'pickpocketing',
  prospecting_loot_template: 'prospecting',
  skinning_loot_template: 'skinning',
  spell_loot_template: 'spell-loot'
}

interface LootEntry extends Evidence {
  id: string
  tableId: string
  chance: number | null
  questRequired: boolean | null
  lootMode: number | null
  groupId: number | null
  minCount: number | null
  maxCount: number | null
  referenceId: string | null
}

export interface LootSource {
  method: 'loot'
  kind: string
  owner: Entity
  ownerEvidence: Evidence
  baseNpc?: Entity
  difficulty?: Evidence & { slot: number | null }
  objectSpawns?: ObjectSpawns
  path: LootEntry[]
}

function lootEntry(match: Row): LootEntry {
  const rules = match.summary === null ? {} : parseObject(match, 'summary')
  const questRequired = number(rules.questRequired)
  return {
    id: textColumn(match, 'id'),
    tableId: textColumn(match, 'table_id'),
    source: textColumn(match, 'source'),
    locator: textColumn(match, 'locator'),
    chance: number(rules.chance),
    questRequired: questRequired === null ? null : questRequired !== 0,
    lootMode: number(rules.lootMode),
    groupId: number(rules.groupId),
    minCount: number(rules.minCount),
    maxCount: number(rules.maxCount),
    referenceId:
      typeof rules.reference === 'number' ? String(rules.reference) : text(rules.reference)
  }
}

export function lootSources(db: DatabaseSync, rows: Row[]): LootSource[] {
  const link = statement(db, 'SELECT * FROM links WHERE link_id = ?')
  const pathEntry = statement(
    db,
    `
    SELECT membership.from_id AS table_id, entry.id, entry.summary, entry.source, entry.locator
    FROM links AS membership JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = membership.to_id
    WHERE membership.link_id = ?
  `
  )
  const cachedEntries = new Map<string, LootEntry>()
  const maps = new Map<string, Map<number, DifficultyRecord[]>>()
  const spawnEvidence = new Map<string, ObjectSpawns>()
  return rows.map((row) => {
    const tableId = textColumn(row, 'table_id')
    const table = tableId.slice(0, tableId.indexOf(':'))
    const ownerLink = requiredRow(link, Number(row.owner_id))
    const ownerType = textColumn(ownerLink, 'from_type')
    const ownerId = textColumn(ownerLink, 'from_id')
    const source: LootSource = {
      method: 'loot',
      kind: lootKinds[table] ?? textColumn(ownerLink, 'relation'),
      owner: entity(db, ownerType, ownerId),
      ownerEvidence: linkEvidence(ownerLink),
      path: []
    }
    if (ownerType === 'game-object') {
      let spawns = spawnEvidence.get(ownerId)
      if (!spawns) {
        spawns = objectSpawns(db, ownerId, maps)
        spawnEvidence.set(ownerId, spawns)
      }
      source.objectSpawns = spawns
    }
    const key = textColumn(row, 'path_key')
    for (let offset = key.length; offset > 0; offset -= 16) {
      const step = key.slice(offset - 16, offset)
      let entry = cachedEntries.get(step)
      if (!entry) {
        const match = requiredRow(pathEntry, Number.parseInt(step, 16))
        entry = lootEntry(match)
        cachedEntries.set(step, entry)
      }
      source.path.push(entry)
    }
    if (row.difficulty_id !== 0) {
      const variant = requiredRow(link, Number(row.difficulty_id))
      const baseId = textColumn(variant, 'from_id')
      source.baseNpc = entity(db, 'npc', baseId)
      const detail = variant.detail === null ? undefined : parseObject(variant, 'detail')
      source.difficulty = {
        ...linkEvidence(variant, undefined, detail),
        slot: number(detail?.difficulty)
      }
    }
    return source
  })
}

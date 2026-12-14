import { entity, lootId, present } from './shared.ts'

import type { TableDefinition } from './shared.ts'

type LootOwner = [type: string, relation: string]

const templates: [table: string, owner?: LootOwner][] = [
  ['creature_loot_template'],
  ['disenchant_loot_template'],
  ['fishing_loot_template', ['area', 'fishing-loot']],
  ['gameobject_loot_template'],
  ['item_loot_template', ['item', 'loot']],
  ['mail_loot_template', ['mail-template', 'loot']],
  ['milling_loot_template', ['item', 'milling-loot']],
  ['pickpocketing_loot_template'],
  ['prospecting_loot_template', ['item', 'prospecting-loot']],
  ['reference_loot_template'],
  ['skinning_loot_template'],
  ['spell_loot_template', ['spell', 'loot']]
]

export const lootTemplateNames = templates.map(([table]) => table)

function lootTable(table: string, owner?: LootOwner): TableDefinition {
  return {
    ...entity(
      'loot-entry',
      `Loot entries and group rules for ${table.replace('_loot_template', '').replaceAll('_', ' ')}`,
      ['Entry', 'Item'],
      {
        summary(row) {
          const reference = present(row.Reference) ? row.Reference : undefined
          return {
            item: reference === undefined ? row.Item : undefined,
            reference,
            chance: row.Chance,
            questRequired: row.QuestRequired,
            lootMode: row.LootMode,
            groupId: row.GroupId,
            minCount: row.MinCount,
            maxCount: row.MaxCount
          }
        }
      }
    ),
    types: ['loot-entry', 'loot-table'],
    write({ id, row, link, group }): void {
      const entry = String(row.Entry)
      const loot = lootId(table, entry)
      const first = group('loot-table', loot, `${table} ${entry}`, `Entry=${entry}`)
      link('loot-table', loot, 'loot-entry', 'loot-entry', id)
      if (present(row.Reference)) {
        link(
          'loot-entry',
          id,
          'references-loot',
          'loot-table',
          lootId('reference_loot_template', row.Reference)
        )
      } else {
        link('loot-entry', id, 'loot-item', 'item', row.Item)
      }
      if (first && owner) {
        const [type, relation] = owner
        link(type, entry, relation, 'loot-table', loot)
      }
    }
  }
}

export const lootTables = Object.fromEntries(
  templates.map(([table, owner]) => [table, lootTable(table, owner)])
)

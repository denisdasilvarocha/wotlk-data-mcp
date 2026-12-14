import { entity, linkLoot, lootId, present } from './shared.ts'

import type { TableDefinition } from './shared.ts'

export const lootTemplateNames = [
  'creature_loot_template',
  'disenchant_loot_template',
  'fishing_loot_template',
  'gameobject_loot_template',
  'item_loot_template',
  'mail_loot_template',
  'milling_loot_template',
  'pickpocketing_loot_template',
  'prospecting_loot_template',
  'reference_loot_template',
  'skinning_loot_template',
  'spell_loot_template'
]

function lootTable(table: string): TableDefinition {
  return {
    ...entity(
      'loot-entry',
      `Loot entries and group rules for ${table.replace('_loot_template', '').replaceAll('_', ' ')}`,
      ['Entry', 'Item'],
      {
        summary(row) {
          return {
            item: present(row.Reference) ? undefined : row.Item,
            reference: present(row.Reference) ? row.Reference : undefined,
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
    write(evidence): void {
      const { id, row, link, group } = evidence
      const entry = String(row.Entry)
      const loot = lootId(table, entry)
      const first = group('loot-table', loot, `${table} ${entry}`, `Entry=${entry}`)
      link('loot-table', loot, 'loot-entry', 'loot-entry', id)
      if (present(row.Reference)) {
        linkLoot(
          evidence,
          'loot-entry',
          id,
          'references-loot',
          'reference_loot_template',
          row.Reference
        )
      } else {
        link('loot-entry', id, 'loot-item', 'item', row.Item)
      }
      if (!first) {
        return
      }
      if (table === 'fishing_loot_template') {
        link('area', entry, 'fishing-loot', 'loot-table', loot)
      }
      if (table === 'prospecting_loot_template' || table === 'milling_loot_template') {
        link(
          'item',
          entry,
          table.startsWith('milling') ? 'milling-loot' : 'prospecting-loot',
          'loot-table',
          loot
        )
      }
      if (table === 'mail_loot_template') {
        link('mail-template', entry, 'loot', 'loot-table', loot)
      }
      if (table === 'item_loot_template') {
        link('item', entry, 'loot', 'loot-table', loot)
      }
      if (table === 'spell_loot_template') {
        link('spell', entry, 'loot', 'loot-table', loot)
      }
    }
  }
}

export const lootTables = Object.fromEntries(
  lootTemplateNames.map((table) => [table, lootTable(table)])
)

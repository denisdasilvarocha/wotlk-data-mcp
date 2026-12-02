import { entity, linkLoot, stagedRow } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

function writeItem(evidence: RowEvidence): void {
  const { id, row, link } = evidence
  for (let slot = 1; slot <= 5; slot += 1) {
    link('item', id, 'spell', 'spell', row[`spellid_${slot}`], {
      slot,
      trigger: row[`spelltrigger_${slot}`],
      charges: row[`spellcharges_${slot}`]
    })
  }
  linkLoot(evidence, 'item', id, 'disenchants-into', 'disenchant_loot_template', row.DisenchantID)
}

export const itemTemplate = entity(
  'item',
  'Item templates, requirements, equipment stats and use effects',
  ['entry'],
  {
    names: ['name'],
    summary(row) {
      return {
        quality: row.Quality,
        class: row.class,
        subclass: row.subclass,
        ...(row.class === 4 ? { armorSubclass: row.subclass } : {}),
        inventoryType: row.InventoryType,
        requiredLevel: row.RequiredLevel,
        itemLevel: row.ItemLevel
      }
    },
    refs: [
      ['itemset', 'item-set', 'item-set'],
      ['startquest', 'quest', 'starts'],
      ['RequiredSkill', 'skill-line', 'requires-skill'],
      ['requiredspell', 'spell', 'requires-spell'],
      ['RequiredReputationFaction', 'faction', 'requires-reputation'],
      ['PageText', 'page-text', 'page'],
      ['GemProperties', 'gem-properties', 'gem-properties'],
      ['socketBonus', 'enchant', 'socket-bonus'],
      ['HolidayId', 'holiday', 'holiday'],
      ['lockid', 'lock', 'lock'],
      ['RandomProperty', 'item-enchantment-group', 'possible-random-enchants'],
      ['RandomSuffix', 'item-enchantment-group', 'possible-random-suffixes']
    ],
    write: writeItem
  }
)

export const professionAndItemTables = {
  skill_discovery_template: stagedRow(
    'skill-discovery',
    'Recipes discoverable after using a skill or discovery spell',
    ['spellId', 'reqSpell'],
    ['spell', 'spellId', 'discovery'],
    [['reqSpell', 'spell', 'trigger-spell']]
  ),
  skill_extra_item_template: stagedRow(
    'crafting-extra-items',
    'Crafting specialization and extra product chance',
    ['spellId'],
    ['spell', 'spellId', 'bonus-products'],
    [['requiredSpecialization', 'spell', 'requires-specialization']]
  ),
  skill_perfect_item_template: stagedRow(
    'crafting-perfect-item',
    'Crafting chance of a perfect product with a specialization',
    ['spellId'],
    ['spell', 'spellId', 'perfect-product'],
    [
      ['requiredSpecialization', 'spell', 'requires-specialization'],
      ['perfectItemType', 'item', 'product']
    ]
  ),
  skill_fishing_base_level: stagedRow(
    'fishing-skill',
    'Base fishing skill by zone or area',
    ['entry'],
    ['area', 'entry', 'fishing-skill']
  ),
  item_enchantment_template: {
    ...entity(
      'item-enchantment-option',
      'Weighted random enchants on an item property or suffix group',
      ['entry', 'ench']
    ),
    types: ['item-enchantment-option', 'item-enchantment-group'],
    write({ id, row, group, link }): void {
      const entry = String(row.entry)
      group('item-enchantment-group', entry, `Item enchantment group ${entry}`, `entry=${entry}`)
      link('item-enchantment-group', entry, 'option', 'item-enchantment-option', id)
    }
  },
  item_set_names: entity(
    'item-name-reference',
    'Server English item names and inventory types used for set items',
    ['entry'],
    {
      names: ['name'],
      refs: [['entry', 'item', 'item']]
    }
  )
} satisfies Record<string, TableDefinition>

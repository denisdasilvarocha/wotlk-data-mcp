import { dbId, rowLink, slots } from './dbc-links/row.ts'
import { writeSpell } from './dbc-links/spell.ts'

import type { CatalogWriter } from './catalog-types.ts'
import type { DbcFields, Relation, RowLink } from './dbc-links/row.ts'

export type { DbcFields } from './dbc-links/row.ts'

const criteriaAssets: Partial<Record<number, Relation>> = {
  0: ['kill-creature', 'npc'],
  1: ['win-battleground-map', 'map'],
  7: ['reach-skill-level', 'skill-line'],
  8: ['complete-achievement', 'achievement'],
  11: ['complete-quests-in-zone', 'area'],
  15: ['complete-battleground-map', 'map'],
  16: ['die-on-map', 'map'],
  20: ['killed-by-creature', 'npc'],
  27: ['complete-quest', 'quest'],
  28: ['be-spell-target', 'spell'],
  29: ['cast-spell', 'spell'],
  31: ['honorable-kill-in-area', 'area'],
  32: ['win-arena-map', 'map'],
  33: ['play-arena-map', 'map'],
  34: ['learn-spell', 'spell'],
  36: ['own-item', 'item'],
  40: ['learn-skill-level', 'skill-line'],
  41: ['use-item', 'item'],
  42: ['loot-item', 'item'],
  43: ['explore-overlay', 'world-map-overlay'],
  46: ['gain-reputation-with', 'faction'],
  52: ['honorable-kill-class', 'class'],
  53: ['honorable-kill-race', 'race'],
  54: ['perform-emote', 'emotes-text'],
  57: ['equip-item', 'item'],
  68: ['use-game-object', 'game-object'],
  69: ['be-spell-target', 'spell'],
  72: ['fish-in-game-object', 'game-object'],
  75: ['learn-skill-line-spells', 'skill-line'],
  110: ['cast-spell', 'spell'],
  112: ['learn-skill-line', 'skill-line']
}

const enchantSpellEffects: Partial<Record<number, string>> = {
  1: 'combat-spell',
  3: 'equip-spell',
  7: 'use-spell'
}

const lockSkills: Partial<Record<number, number>> = {
  1: 633,
  2: 182,
  3: 186,
  19: 356,
  20: 773
}

function writeItemSet(fields: DbcFields, link: RowLink): void {
  for (const [slot, itemId] of slots(fields.ItemID).entries()) {
    link('member-item', 'item', itemId, { slot: slot + 1 })
  }
  const thresholds = slots(fields.SetThreshold)
  for (const [slot, spellId] of slots(fields.SetSpellID).entries()) {
    link('bonus-spell', 'spell', spellId, { slot: slot + 1, requiredPieces: thresholds[slot] })
  }
  link('required-skill', 'skill-line', fields.RequiredSkill, { rank: fields.RequiredSkillRank })
}

function writeSkillLineAbility(
  id: string,
  fields: DbcFields,
  source: string,
  writer: CatalogWriter
): void {
  const link = rowLink(writer, source, 'skill-line-ability', id)
  link('skill-line', 'skill-line', fields.SkillLine)
  link('spell', 'spell', fields.Spell)
  const spellId = dbId(fields.Spell)
  if (spellId !== undefined) {
    rowLink(writer, source, 'spell', spellId)('skill-line', 'skill-line', fields.SkillLine, {
      abilityId: id,
      acquireMethod: fields.AcquireMethod,
      minimumRank: fields.MinSkillLineRank,
      trivialRankLow: fields.TrivialSkillLineRankLow,
      trivialRankHigh: fields.TrivialSkillLineRankHigh,
      raceMask: fields.RaceMask,
      classMask: fields.ClassMask,
      excludedRaceMask: fields.ExcludeRace,
      excludedClassMask: fields.ExcludeClass
    })
  }
}

function writeItemExtendedCost(fields: DbcFields, link: RowLink): void {
  const counts = slots(fields.ItemCount)
  for (const [slot, itemId] of slots(fields.ItemID).entries()) {
    link('required-item', 'item', itemId, { slot: slot + 1, count: counts[slot] })
  }
}

function writeEnchantment(fields: DbcFields, link: RowLink): void {
  const args = slots(fields.EffectArg)
  for (const [effectIndex, effect] of slots(fields.Effect).entries()) {
    const relation = typeof effect === 'number' ? enchantSpellEffects[effect] : undefined
    if (relation !== undefined) {
      link(relation, 'spell', args[effectIndex], { effect, effectIndex })
    }
  }
  link('gem-item', 'item', fields.Src_itemID)
}

function writeCriteria(fields: DbcFields, link: RowLink): void {
  const { Type: criteriaType, Asset_ID: asset, Quantity: quantity } = fields
  const target = typeof criteriaType === 'number' ? criteriaAssets[criteriaType] : undefined
  if (target !== undefined) {
    link(...target, asset, { criteriaType, quantity })
  }
}

function writeLock(fields: DbcFields, link: RowLink): void {
  const indices = slots(fields.Index)
  const skills = slots(fields.Skill)
  for (const [slot, type] of slots(fields.Type).entries()) {
    const index = indices[slot]
    if (type === 1) {
      link('key-item', 'item', index, { slot })
    } else if (type === 2 && typeof index === 'number') {
      link('required-skill', 'skill-line', lockSkills[index], {
        slot,
        lockType: index,
        rank: skills[slot]
      })
    } else if (type === 3) {
      link('required-spell', 'spell', index, { slot })
    }
  }
}

export function writeDbcLinks(
  table: string,
  id: string,
  fields: DbcFields,
  source: string,
  writer: CatalogWriter,
  summonProperties?: ReadonlyMap<number, DbcFields>
): void {
  switch (table) {
    case 'Spell':
      writeSpell(id, fields, source, writer, summonProperties)
      break
    case 'ItemSet':
      writeItemSet(fields, rowLink(writer, source, 'item-set', id))
      break
    case 'SkillLineAbility':
      writeSkillLineAbility(id, fields, source, writer)
      break
    case 'ItemExtendedCost':
      writeItemExtendedCost(fields, rowLink(writer, source, 'item-extended-cost', id))
      break
    case 'SpellItemEnchantment':
      writeEnchantment(fields, rowLink(writer, source, 'enchant', id))
      break
    case 'Achievement_Criteria':
      writeCriteria(fields, rowLink(writer, source, 'achievement-criteria', id))
      break
    case 'Lock':
      writeLock(fields, rowLink(writer, source, 'lock', id))
      break
  }
}

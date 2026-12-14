import { collectEffect, CREATE_TAMED_PET, writeCollectibles } from './collectibles.ts'
import { rowLink, slots } from './row.ts'

import type { CatalogWriter } from '../catalog-types.ts'
import type { Classifications, Effect } from './collectibles.ts'
import type { DbcFields, Relation, RowLink } from './row.ts'

const CREATE_ITEM = 24
const SUMMON_CHANGE_ITEM = 34
const LEARN_SPELL = 36
const ENCHANT_ITEM = 53
const LEARN_PET_SPELL = 57
const CREATE_RANDOM_ITEM = 59
const CREATE_ITEM_2 = 157

const spellMiscTargets: Partial<Record<number, Relation>> = {
  16: ['completes-quest', 'quest'],
  44: ['advances-skill', 'skill-line'],
  [ENCHANT_ITEM]: ['applies-enchant', 'enchant'],
  54: ['applies-enchant', 'enchant'],
  76: ['summons-game-object', 'game-object'],
  90: ['creature-kill-credit', 'npc'],
  103: ['grants-reputation-with', 'faction'],
  104: ['summons-game-object', 'game-object'],
  105: ['summons-game-object', 'game-object'],
  106: ['summons-game-object', 'game-object'],
  107: ['summons-game-object', 'game-object'],
  118: ['skill-effect', 'skill-line'],
  123: ['activates-taxi-path', 'taxi-path'],
  134: ['creature-kill-credit', 'npc'],
  139: ['resets-quest', 'quest'],
  147: ['fails-quest', 'quest'],
  150: ['starts-quest', 'quest'],
  [CREATE_TAMED_PET]: ['creates-tamed-pet', 'npc'],
  156: ['applies-enchant', 'enchant']
}

function isLootCrafting(fields: DbcFields): boolean {
  const [firstEffect] = slots(fields.Effect)
  const [firstItem] = slots(fields.EffectItemType)
  const [firstCategory] = slots(fields.RequiredTotemCategoryID)
  const [firstTotem] = slots(fields.Totem)

  return (
    firstEffect === CREATE_RANDOM_ITEM ||
    (firstEffect === CREATE_ITEM_2 &&
      (Boolean(firstCategory) || (Boolean(firstTotem) && fields.SpellIconID === 1) || !firstItem))
  )
}

function writeRequirements(fields: DbcFields, link: RowLink): void {
  const reagentCounts = slots(fields.ReagentCount)
  for (const [slot, itemId] of slots(fields.Reagent).entries()) {
    link('reagent', 'item', itemId, { slot: slot + 1, count: reagentCounts[slot] })
  }
  for (const [slot, itemId] of slots(fields.Totem).entries()) {
    link('requires-tool-item', 'item', itemId, { slot: slot + 1 })
  }
  link('requires-caster-aura', 'spell', fields.CasterAuraSpell)
  link('requires-target-aura', 'spell', fields.TargetAuraSpell)
  link('excludes-caster-aura', 'spell', fields.ExcludeCasterAuraSpell)
  link('excludes-target-aura', 'spell', fields.ExcludeTargetAuraSpell)
}

function writeEffect(fields: DbcFields, link: RowLink, detail: Effect): void {
  const { effect, effectIndex } = detail
  const itemId = slots(fields.EffectItemType)[effectIndex]
  const misc = slots(fields.EffectMiscValue)[effectIndex]
  const miscTarget = spellMiscTargets[effect]
  if (miscTarget !== undefined) {
    link(...miscTarget, misc, detail)
  }

  const triggerRelation =
    effect === LEARN_SPELL || effect === LEARN_PET_SPELL ? 'learns-spell' : 'effect-trigger-spell'
  link(triggerRelation, 'spell', slots(fields.EffectTriggerSpell)[effectIndex], detail)

  if (effect === CREATE_ITEM || (effect === CREATE_ITEM_2 && !isLootCrafting(fields))) {
    link('creates-item', 'item', itemId, detail)
  } else if (effect === ENCHANT_ITEM) {
    link('creates-item', 'item', itemId, { ...detail, condition: 'when cast on vellum' })
  } else if (effect === SUMMON_CHANGE_ITEM) {
    link('transforms-into-item', 'item', itemId, detail)
  }
}

export function writeSpell(
  id: string,
  fields: DbcFields,
  source: string,
  writer: CatalogWriter,
  summonProperties?: ReadonlyMap<number, DbcFields>
): void {
  const link = rowLink(writer, source, 'spell', id)
  writeRequirements(fields, link)
  const classifications: Classifications = new Map()
  for (const [effectIndex, effect] of slots(fields.Effect).entries()) {
    if (typeof effect !== 'number' || effect === 0) {
      continue
    }

    const detail = { effectIndex, effect }
    writeEffect(fields, link, detail)
    collectEffect(fields, link, classifications, detail, summonProperties)
  }
  writeCollectibles(id, fields, source, writer, classifications)
}

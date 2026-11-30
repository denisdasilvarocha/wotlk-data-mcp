import type { CatalogWriter } from './catalog-types.ts'

type DbcValue = string | number | (string | number)[]
export type DbcFields = Record<string, DbcValue>

type Relation = [relation: string, targetType: string]
type RowLink = (
  relation: string,
  targetType: string,
  value?: DbcValue,
  detail?: Record<string, unknown>
) => void
type CollectibleType = 'mount' | 'companion' | 'pet'
type SummonClassification = { type: 'pet' | 'companion'; reason: string } | { type: 'vehicle' }

interface Classification {
  reason: string
  effect: number
  effectIndex: number
  creatureId: string | null
  summonPropertiesId?: number
}

const APPLY_AURA = 6
const CREATE_ITEM = 24
const SUMMON = 28
const SUMMON_CHANGE_ITEM = 34
const LEARN_SPELL = 36
const ENCHANT_ITEM = 53
const SUMMON_PET = 56
const LEARN_PET_SPELL = 57
const CREATE_RANDOM_ITEM = 59
const MOUNTED_AURA = 78
const CREATE_TAMED_PET = 153
const CREATE_ITEM_2 = 157

const SUMMON_CONTROL_PET = 2
const SUMMON_CONTROL_VEHICLE = 4
const SUMMON_TITLE_MINIPET = 5
const SUMMON_TITLE_VEHICLE = 9
const SUMMON_TITLE_VEHICLE_2 = 10
const SUMMON_GUARDIAN_FLAG = 512

// https://github.com/TrinityCore/TrinityCore/blob/bc47ca8fe5b4a8f20272bbc0847217653cc95dc9/src/server/game/Spells/SpellEffects.cpp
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

// https://github.com/TrinityCore/TrinityCore/blob/bc47ca8fe5b4a8f20272bbc0847217653cc95dc9/src/server/shared/DataStores/DBCStructure.h#L52-L159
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

// SkillByLockType in TrinityCore SharedDefines.h at bc47ca8fe5b4a8f20272bbc0847217653cc95dc9.
const lockSkills: Partial<Record<number, number>> = {
  1: 633,
  2: 182,
  3: 186,
  19: 356,
  20: 773
}

function slots(value: DbcValue | undefined): (string | number)[] {
  return Array.isArray(value) ? value : []
}

function dbId(value: DbcValue | undefined, min = 1): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min) {
    return String(value)
  }
  return undefined
}

function rowLink(writer: CatalogWriter, source: string, fromType: string, fromId: string): RowLink {
  return (relation, toType, value, detail): void => {
    const toId = dbId(value, toType === 'map' ? 0 : 1)
    if (toId !== undefined) {
      writer.link({ fromType, fromId, relation, toType, toId, source, detail })
    }
  }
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

function isLootCrafting(fields: DbcFields): boolean {
  const [firstEffect] = slots(fields.Effect)
  const [firstItem] = slots(fields.EffectItemType)
  const [firstCategory] = slots(fields.RequiredTotemCategoryID)
  const [firstTotem] = slots(fields.Totem)

  // IsLootCrafting in 3.3.5 SpellInfo.cpp includes inscription cards with a tool.
  return (
    firstEffect === CREATE_RANDOM_ITEM ||
    (firstEffect === CREATE_ITEM_2 &&
      (Boolean(firstCategory) || (Boolean(firstTotem) && fields.SpellIconID === 1) || !firstItem))
  )
}

function classifySummon(properties: DbcFields | undefined): SummonClassification | undefined {
  if (properties === undefined) {
    return undefined
  }
  const { Control: control, Title: title, Flags: flags } = properties
  const useTitle =
    (control === 0 || control === 1 || control === 5) &&
    typeof flags === 'number' &&
    (flags & SUMMON_GUARDIAN_FLAG) === 0
  if (control === SUMMON_CONTROL_PET) {
    return { type: 'pet', reason: 'SUMMON_CATEGORY_PET' }
  }
  if (useTitle && title === SUMMON_TITLE_MINIPET) {
    return { type: 'companion', reason: 'SUMMON_TYPE_MINIPET' }
  }
  if (
    control === SUMMON_CONTROL_VEHICLE ||
    (useTitle && (title === SUMMON_TITLE_VEHICLE || title === SUMMON_TITLE_VEHICLE_2))
  ) {
    return { type: 'vehicle' }
  }
  return undefined
}

function writeSpell(
  id: string,
  fields: DbcFields,
  source: string,
  writer: CatalogWriter,
  summonProperties?: ReadonlyMap<number, DbcFields>
): void {
  const link = rowLink(writer, source, 'spell', id)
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

  const auras = slots(fields.EffectAura)
  const miscValues = slots(fields.EffectMiscValue)
  const miscValuesB = slots(fields.EffectMiscValueB)
  const triggerSpells = slots(fields.EffectTriggerSpell)
  const itemTypes = slots(fields.EffectItemType)
  const classifications = new Map<CollectibleType, Classification[]>()

  for (const [effectIndex, effect] of slots(fields.Effect).entries()) {
    if (typeof effect !== 'number' || effect === 0) {
      continue
    }

    const detail = { effectIndex, effect }
    const itemId = itemTypes[effectIndex]
    const misc = miscValues[effectIndex]
    const propertiesId = miscValuesB[effectIndex]
    const miscTarget = spellMiscTargets[effect]
    if (miscTarget !== undefined) {
      link(...miscTarget, misc, detail)
    }

    const triggerRelation =
      effect === LEARN_SPELL || effect === LEARN_PET_SPELL ? 'learns-spell' : 'effect-trigger-spell'
    link(triggerRelation, 'spell', triggerSpells[effectIndex], detail)

    if (effect === CREATE_ITEM || (effect === CREATE_ITEM_2 && !isLootCrafting(fields))) {
      link('creates-item', 'item', itemId, detail)
    } else if (effect === ENCHANT_ITEM) {
      link('creates-item', 'item', itemId, { ...detail, condition: 'when cast on vellum' })
    } else if (effect === SUMMON_CHANGE_ITEM) {
      link('transforms-into-item', 'item', itemId, detail)
    }

    const creatureId = dbId(misc)
    if (effect === APPLY_AURA && auras[effectIndex] === MOUNTED_AURA) {
      link('mount-creature', 'npc', misc, { ...detail, aura: MOUNTED_AURA })
      addClassification(classifications, 'mount', {
        ...detail,
        reason: 'SPELL_AURA_MOUNTED',
        creatureId: creatureId ?? null
      })
    } else if ((effect === SUMMON_PET || effect === CREATE_TAMED_PET) && creatureId !== undefined) {
      if (effect === SUMMON_PET) {
        link('summons-creature', 'npc', misc, detail)
      }
      addClassification(classifications, 'pet', {
        ...detail,
        reason: effect === SUMMON_PET ? 'SPELL_EFFECT_SUMMON_PET' : 'SPELL_EFFECT_CREATE_TAMED_PET',
        creatureId
      })
    } else if (effect === SUMMON) {
      link('summon-properties', 'summon-properties', propertiesId, detail)
      if (creatureId !== undefined) {
        link('summons-creature', 'npc', misc, detail)
        if (typeof propertiesId === 'number') {
          const classification = classifySummon(summonProperties?.get(propertiesId))
          if (classification?.type === 'vehicle') {
            link('summons-vehicle-creature', 'npc', misc, {
              ...detail,
              summonPropertiesId: propertiesId
            })
          } else if (classification !== undefined) {
            addClassification(classifications, classification.type, {
              ...detail,
              reason: classification.reason,
              creatureId,
              summonPropertiesId: propertiesId
            })
          }
        }
      }
    }
  }

  for (const [type, classification] of classifications) {
    writer.record({
      type,
      id,
      name:
        typeof fields.Name_lang === 'string'
          ? fields.Name_lang.trim() || `Spell ${id}`
          : `Spell ${id}`,
      source,
      locator: `Spell.dbc#ID=${id}`,
      summary: { spellId: id, acquisition: 'unknown' },
      detail: { spellId: id, acquisition: 'unknown', classification }
    })
    writer.link({
      fromType: type,
      fromId: id,
      relation: 'spell',
      toType: 'spell',
      toId: id,
      source
    })
    for (const entry of classification) {
      if (entry.creatureId !== null) {
        writer.link({
          fromType: type,
          fromId: id,
          relation: 'creature',
          toType: 'npc',
          toId: entry.creatureId,
          source,
          detail: { effectIndex: entry.effectIndex }
        })
      }
    }
  }
}

function addClassification(
  classifications: Map<CollectibleType, Classification[]>,
  type: CollectibleType,
  classification: Classification
): void {
  const existing = classifications.get(type)
  if (existing !== undefined) {
    existing.push(classification)
  } else {
    classifications.set(type, [classification])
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

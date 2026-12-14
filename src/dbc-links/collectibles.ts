import { dbId, slots } from './row.ts'

import type { CatalogWriter } from '../catalog-types.ts'
import type { DbcFields, RowLink } from './row.ts'

type CollectibleType = 'mount' | 'companion' | 'pet'
type SummonClassification = { type: 'pet' | 'companion'; reason: string } | { type: 'vehicle' }

interface Classification {
  reason: string
  effect: number
  effectIndex: number
  creatureId: string | null
  summonPropertiesId?: number
}

export type Classifications = Map<CollectibleType, Classification[]>
export type Effect = { effectIndex: number; effect: number }

const APPLY_AURA = 6
const SUMMON = 28
const SUMMON_PET = 56
const MOUNTED_AURA = 78
export const CREATE_TAMED_PET = 153

const SUMMON_CONTROL_PET = 2
const SUMMON_CONTROL_VEHICLE = 4
const SUMMON_TITLE_MINIPET = 5
const SUMMON_TITLE_VEHICLE = 9
const SUMMON_TITLE_VEHICLE_2 = 10
const SUMMON_GUARDIAN_FLAG = 512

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

function addClassification(
  classifications: Classifications,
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

function writeSummon(
  link: RowLink,
  classifications: Classifications,
  detail: Effect,
  misc: string | number,
  propertiesId: string | number,
  summonProperties?: ReadonlyMap<number, DbcFields>
): void {
  link('summon-properties', 'summon-properties', propertiesId, detail)
  const creatureId = dbId(misc)
  if (creatureId === undefined) {
    return
  }
  link('summons-creature', 'npc', misc, detail)
  if (typeof propertiesId !== 'number') {
    return
  }
  const classification = classifySummon(summonProperties?.get(propertiesId))
  if (classification?.type === 'vehicle') {
    link('summons-vehicle-creature', 'npc', misc, { ...detail, summonPropertiesId: propertiesId })
  } else if (classification !== undefined) {
    addClassification(classifications, classification.type, {
      ...detail,
      reason: classification.reason,
      creatureId,
      summonPropertiesId: propertiesId
    })
  }
}

export function collectEffect(
  fields: DbcFields,
  link: RowLink,
  classifications: Classifications,
  detail: Effect,
  summonProperties?: ReadonlyMap<number, DbcFields>
): void {
  const { effectIndex, effect } = detail
  const misc = slots(fields.EffectMiscValue)[effectIndex]
  if (effect === SUMMON) {
    const propertiesId = slots(fields.EffectMiscValueB)[effectIndex]
    writeSummon(link, classifications, detail, misc, propertiesId, summonProperties)
    return
  }
  const creatureId = dbId(misc)
  if (effect === APPLY_AURA && slots(fields.EffectAura)[effectIndex] === MOUNTED_AURA) {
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
  }
}

export function writeCollectibles(
  id: string,
  fields: DbcFields,
  source: string,
  writer: CatalogWriter,
  classifications: Classifications
): void {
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

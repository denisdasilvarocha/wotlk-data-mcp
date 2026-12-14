import { optionalText } from './shared/values.ts'
import { effects, positiveId } from './spell-effects.ts'
import { statement } from './statements.ts'

import type { CatalogRecord } from './catalog-types.ts'
import type { SpellEffect } from './spell-effects.ts'
import type { DatabaseSync } from 'node:sqlite'

interface DurationSource {
  index: number
  source: string
  locator: string
}

type Duration =
  | { kind: 'none' | 'unavailable'; index?: number }
  | ({ kind: 'infinite' } & DurationSource)
  | ({ kind: 'fixed'; seconds: number } & DurationSource)
  | ({
      kind: 'scaled' | 'inconsistent'
      baseSeconds: number
      maxSeconds: number | null
      perLevelSeconds: number
      comboPointSeconds?: { points: number; seconds: number }[]
    } & DurationSource)

interface References {
  effectTriggerSlots: number[]
  tooltipDuration: boolean
}

interface SpellReference extends References {
  spellId: string
  name?: string
  source?: string
  locator?: string
  duration: Duration
}

interface SpellFacts {
  spellId: string
  name: string
  rank?: string
  duration: Duration
  effects: SpellEffect[]
  durationReferences: SpellReference[]
  durationReferenceCount: number
}

const maxDurationReferences = 12
const requiresComboPoints = 0x00500000

const durationQuery = `SELECT source, locator,
    json_extract(detail, '$.Duration') AS base,
    json_extract(detail, '$.MaxDuration') AS maximum,
    json_extract(detail, '$.DurationPerLevel') AS perLevel
  FROM records WHERE type = 'spell-duration' AND id = ?`
const referenceQuery = `SELECT name, source, locator,
    json_extract(detail, '$.DurationIndex') AS durationIndex,
    json_extract(detail, '$.AttributesEx') AS attributesEx
  FROM records WHERE type = 'spell' AND id = ?`

function rank(fields: Record<string, unknown> | undefined): string | undefined {
  const value = optionalText(fields?.NameSubtext_lang)?.trim()
  return value === '' ? undefined : value
}

function dbcDuration(db: DatabaseSync, index: unknown, attributesEx: unknown): Duration {
  if (index === 0) {
    return { kind: 'none', index }
  }
  const id = positiveId(index)
  if (id === undefined) {
    return { kind: 'unavailable' }
  }
  const row = statement(db, durationQuery).get(String(id))
  if (
    typeof row?.base !== 'number' ||
    typeof row.maximum !== 'number' ||
    typeof row.perLevel !== 'number' ||
    typeof row.source !== 'string' ||
    typeof row.locator !== 'string'
  ) {
    return { kind: 'unavailable', index: id }
  }

  const evidence = { index: id, source: row.source, locator: row.locator }
  if (row.base === -1) {
    return { kind: 'infinite', ...evidence }
  }
  const baseMs = Math.abs(row.base)
  const maxMs = row.maximum === -1 ? null : Math.abs(row.maximum)
  const baseSeconds = baseMs / 1000
  const maxSeconds = maxMs === null ? null : maxMs / 1000
  const perLevelSeconds = row.perLevel / 1000
  if (baseSeconds === maxSeconds && perLevelSeconds === 0) {
    return { kind: 'fixed', seconds: baseSeconds, ...evidence }
  }
  const kind = maxSeconds !== null && baseSeconds > maxSeconds ? 'inconsistent' : 'scaled'
  const comboPointSeconds =
    maxMs !== null &&
    maxMs > baseMs &&
    typeof attributesEx === 'number' &&
    (attributesEx & requiresComboPoints) !== 0
      ? [1, 2, 3, 4, 5].map((points) => ({
          points,
          seconds: (baseMs + Math.trunc(((maxMs - baseMs) * points) / 5)) / 1000
        }))
      : undefined
  return { kind, baseSeconds, maxSeconds, perLevelSeconds, comboPointSeconds, ...evidence }
}

export function spellFacts(db: DatabaseSync, record: CatalogRecord): SpellFacts | undefined {
  if (record.type !== 'spell' || record.detail?.DurationIndex === undefined) {
    return undefined
  }

  const spellEffects = effects(record.detail)
  const references = new Map<string, References>()
  function reference(id: string): References {
    const found = references.get(id)
    if (found) {
      return found
    }
    const value: References = { effectTriggerSlots: [], tooltipDuration: false }
    references.set(id, value)
    return value
  }
  for (const { slot, triggerSpellId } of spellEffects) {
    if (triggerSpellId !== undefined && triggerSpellId !== record.id) {
      reference(triggerSpellId).effectTriggerSlots.push(slot)
    }
  }

  for (const tooltip of [record.detail.Description_lang, record.detail.AuraDescription_lang]) {
    if (typeof tooltip !== 'string') {
      continue
    }
    for (const [, spellId] of tooltip.matchAll(/\$(?:[*/]\d+;)?([1-9]\d*)d\b/gi)) {
      if (spellId !== record.id) {
        reference(spellId).tooltipDuration = true
      }
    }
  }

  const durationReferences: SpellReference[] = []
  for (const [spellId, evidence] of references) {
    if (durationReferences.length === maxDurationReferences) {
      break
    }
    const row = statement(db, referenceQuery).get(spellId)
    durationReferences.push({
      spellId,
      name: optionalText(row?.name),
      source: optionalText(row?.source),
      locator: optionalText(row?.locator),
      ...evidence,
      duration: dbcDuration(db, row?.durationIndex, row?.attributesEx)
    })
  }
  return {
    spellId: record.id,
    name: record.name,
    rank: rank(record.detail) ?? rank(record.summary),
    duration: dbcDuration(db, record.detail.DurationIndex, record.detail.AttributesEx),
    effects: spellEffects,
    durationReferenceCount: references.size,
    durationReferences
  }
}

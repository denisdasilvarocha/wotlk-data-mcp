import { effects, positiveId } from './spell-effects.ts'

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

interface SpellReference {
  spellId: string
  name?: string
  source?: string
  locator?: string
  effectTriggerSlots: number[]
  tooltipDuration: boolean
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

function rank(fields: Record<string, unknown> | undefined): string | undefined {
  const value = fields?.NameSubtext_lang
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function dbcDuration(db: DatabaseSync, index: unknown, attributesEx: unknown): Duration {
  if (index === 0) {
    return { kind: 'none', index }
  }
  const id = positiveId(index)
  if (id === undefined) {
    return { kind: 'unavailable' }
  }
  const row = db
    .prepare(`
    SELECT source, locator,
      json_extract(detail, '$.Duration') AS base,
      json_extract(detail, '$.MaxDuration') AS maximum,
      json_extract(detail, '$.DurationPerLevel') AS perLevel
    FROM records
    WHERE type = 'spell-duration' AND id = ?
  `)
    .get(String(id))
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
  const effectReferences = new Map<string, number[]>()
  for (const { slot, triggerSpellId } of spellEffects) {
    if (triggerSpellId !== undefined && triggerSpellId !== record.id) {
      const slots = effectReferences.get(triggerSpellId) ?? []
      slots.push(slot)
      effectReferences.set(triggerSpellId, slots)
    }
  }

  const tooltipReferences = new Set<string>()
  for (const tooltip of [record.detail.Description_lang, record.detail.AuraDescription_lang]) {
    if (typeof tooltip !== 'string') {
      continue
    }
    for (const [, spellId] of tooltip.matchAll(/\$(?:[*/]\d+;)?([1-9]\d*)d\b/gi)) {
      if (spellId !== record.id) {
        tooltipReferences.add(spellId)
      }
    }
  }

  const references = new Set([...effectReferences.keys(), ...tooltipReferences])
  const lookup = db.prepare(`
    SELECT name, source, locator, json_extract(detail, '$.DurationIndex') AS durationIndex,
      json_extract(detail, '$.AttributesEx') AS attributesEx
    FROM records
    WHERE type = 'spell' AND id = ?
  `)
  return {
    spellId: record.id,
    name: record.name,
    rank: rank(record.detail) ?? rank(record.summary),
    duration: dbcDuration(db, record.detail.DurationIndex, record.detail.AttributesEx),
    effects: spellEffects,
    durationReferenceCount: references.size,
    durationReferences: Array.from(references)
      .slice(0, maxDurationReferences)
      .map((spellId) => {
        const row = lookup.get(spellId)
        return {
          spellId,
          name: typeof row?.name === 'string' ? row.name : undefined,
          source: typeof row?.source === 'string' ? row.source : undefined,
          locator: typeof row?.locator === 'string' ? row.locator : undefined,
          effectTriggerSlots: effectReferences.get(spellId) ?? [],
          tooltipDuration: tooltipReferences.has(spellId),
          duration: dbcDuration(db, row?.durationIndex, row?.attributesEx)
        }
      })
  }
}

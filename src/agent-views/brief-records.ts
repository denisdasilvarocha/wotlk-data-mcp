import { parseObject } from '../query-primitives.ts'
import { detail, search } from '../query.ts'
import { effects } from '../spell-effects.ts'
import { statement } from '../statements.ts'
import { briefCoverage } from './brief-coverage.ts'

import type { RecordKey, SearchArgs, SearchResult } from '../query.ts'
import type { DatabaseSync } from 'node:sqlite'

type Row = SearchResult['records'][number]
type Projection = { fields?: string[]; coverage?: 'compact' | 'full' }
const schools = ['physical', 'holy', 'fire', 'nature', 'frost', 'shadow', 'arcane']
const qualities = [
  'poor',
  'normal',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'artifact',
  'heirloom'
]

function school(mask: unknown): unknown {
  if (typeof mask !== 'number' || !Number.isInteger(mask) || mask < 1 || mask > 127) {
    return mask
  }
  return schools.filter((_, index) => mask & (1 << index)).join('+')
}

function spellEffects(raw: Record<string, unknown>): string[] {
  return effects(raw).map(({ name, effectId, aura, triggerSpellId }) => {
    const action = name ?? `effect ${effectId}`
    const applied = aura ? ` (${aura.name ?? `aura ${aura.id}`})` : ''
    return action + applied + (triggerSpellId ? ` → ${triggerSpellId}` : '')
  })
}

function extra(db: DatabaseSync, row: Row, fields: string[] | undefined, single: boolean): object {
  const { type, id } = row
  const spell = type === 'spell' && (fields?.includes('effects') ?? single)
  const lua = type.startsWith('lua-') && (fields?.includes('signature') ?? single)
  const evidence =
    !row.source && (fields?.some((key) => key === 'source' || key === 'locator') ?? false)
  if (!spell && !lua && !evidence) {
    return {}
  }
  const found = statement(
    db,
    'SELECT source, locator, detail FROM records WHERE type=? AND id=?'
  ).get(type, id)
  if (!found) {
    return {}
  }
  const raw = found.detail && (spell || lua) ? parseObject(found, 'detail') : {}
  return {
    source: found.source,
    locator: found.locator,
    effects: spell ? spellEffects(raw) : undefined,
    signature: lua ? raw.signature : undefined
  }
}

function project(
  db: DatabaseSync,
  row: Row,
  fields: string[] | undefined,
  single: boolean
): object {
  const { id, name, type, source, locator, summary = {}, craftingSpells } = row
  const { quality, SchoolMask, SpellLevel, NameSubtext_lang, uncertainty, availability, ...rest } =
    summary
  const values: Record<string, unknown> = {
    ...(fields || row.source || type === 'offset' ? rest : {}),
    id,
    name,
    type,
    source,
    locator,
    craftingSpells,
    quality: typeof quality === 'number' ? (qualities[quality] ?? quality) : quality,
    ...(type === 'spell' && {
      rank: NameSubtext_lang,
      ...((single || fields) && { level: SpellLevel, school: school(SchoolMask) })
    }),
    ...extra(db, row, fields, single),
    uncertainty,
    availability
  }
  const keys = fields ? [...fields, 'uncertainty', 'availability'] : Object.keys(values)
  return Object.fromEntries(
    keys
      .filter((key) => {
        const value = values[key]
        return (
          Object.hasOwn(values, key) &&
          value != null &&
          value !== '' &&
          !(Array.isArray(value) && value.length === 0)
        )
      })
      .map((key) => [key, values[key]])
  )
}

export function briefRecord(db: DatabaseSync, args: RecordKey & Projection): object {
  const { record, coverage, ...navigation } = detail(db, { ...args, view: 'compact' })
  return {
    ...navigation,
    coverage: briefCoverage(coverage, args.coverage),
    ...(record ? { record: project(db, record, args.fields, true) } : { status: 'missing-entity' })
  }
}

export function briefSearch(db: DatabaseSync, args: SearchArgs & Projection): object {
  const { records, coverage, ...page } = search(db, args)
  const single = records.length === 1 && !page.nextCursor && !args.cursor
  return {
    ...page,
    coverage: briefCoverage(coverage, args.coverage),
    records: records.map((row) => project(db, row, args.fields, single))
  }
}

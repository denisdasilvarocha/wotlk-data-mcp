import { craftingMaterials } from '../crafting.ts'
import { relationships } from '../query.ts'
import { trainerSpells } from '../services.ts'
import { briefCoverage } from './brief-coverage.ts'
import { compactRows } from './compact.ts'

import type { RelationshipArgs, RelationshipResult } from '../query.ts'
import type { DatabaseSync } from 'node:sqlite'

type Links = Omit<RelationshipArgs, 'view'> & {
  view?: 'brief' | 'compact' | 'summary' | 'detail' | 'list'
}
type Lessons = Parameters<typeof trainerSpells>[1] & { view?: 'detail' | 'list' }
type Materials = Parameters<typeof craftingMaterials>[1] & { view?: 'detail' | 'shopping' }

export function readLinks(db: DatabaseSync, { view, ...args }: Links): object {
  if (view !== 'brief' && view !== 'compact' && view !== 'list') {
    return relationships(db, { ...args, view })
  }
  const { links, ...page } = relationships(db, args)
  const rows = links.map((link) => listLink(link, view !== 'list'))
  if (view === 'list') {
    return { ...page, links: rows }
  }
  const { coverage, ...context } = page
  return {
    ...context,
    coverage: briefCoverage(coverage, args.coverage),
    links: view === 'compact' ? compactRows(rows) : rows
  }
}

function listLink(
  link: RelationshipResult['links'][number],
  brief: boolean
): Record<string, unknown> {
  const { record, detail, source, locator, direction, relation } = link
  const outgoing = direction === 'outgoing'
  const rank = record?.summary?.NameSubtext_lang
  return {
    direction,
    relation,
    type: outgoing ? link.toType : link.fromType,
    id: outgoing ? link.toId : link.fromId,
    name: record?.name,
    available: record === null ? false : brief ? undefined : true,
    ...(brief && {
      uncertainty: record?.summary?.uncertainty,
      availability: record?.summary?.availability,
      rank: typeof rank === 'string' && rank.length ? rank : detail?.rank,
      count: detail?.count ?? detail?.quantity
    }),
    source,
    locator: locator ?? detail?.locator
  }
}

export function readLessons(db: DatabaseSync, { view, ...args }: Lessons): object {
  const data = trainerSpells(db, args)
  if (view !== 'list') {
    return data
  }
  return {
    ...data,
    spells: data.spells.map(({ spell, rank, rankNumber, rankEvidence, lesson, learns }) => ({
      spell,
      rank,
      rankNumber,
      rankEvidence,
      learns,
      lesson: { trainerId: lesson.trainerId, source: lesson.source, locator: lesson.locator }
    }))
  }
}

export function readMaterials(db: DatabaseSync, { view, ...args }: Materials): object {
  const plan = craftingMaterials(db, args)
  if (view !== 'shopping') {
    return plan
  }
  const { crafts, ...shopping } = plan
  return { ...shopping, recipes: crafts.map(({ spell }) => spell) }
}

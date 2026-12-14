import { craftingMaterials } from '../crafting.ts'
import { relationships } from '../query.ts'
import { trainerSpells } from '../services.ts'

import type { RelationshipArgs } from '../query.ts'
import type { DatabaseSync } from 'node:sqlite'

type Links = Omit<RelationshipArgs, 'view'> & { view?: 'summary' | 'detail' | 'list' }
type Lessons = Parameters<typeof trainerSpells>[1] & { view?: 'detail' | 'list' }
type Materials = Parameters<typeof craftingMaterials>[1] & { view?: 'detail' | 'shopping' }

export function readLinks(db: DatabaseSync, { view, ...args }: Links): object {
  if (view !== 'list') {
    return relationships(db, { ...args, view })
  }
  const { links, ...page } = relationships(db, args)
  return {
    ...page,
    links: links.map((link) => {
      const { record, direction, relation, source, locator } = link
      const outgoing = direction === 'outgoing'
      return {
        direction,
        relation,
        type: outgoing ? link.toType : link.fromType,
        id: outgoing ? link.toId : link.fromId,
        name: record?.name,
        available: record !== null,
        source,
        locator: locator ?? link.detail?.locator
      }
    })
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

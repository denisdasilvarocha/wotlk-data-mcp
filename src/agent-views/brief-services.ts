import { craftingMaterials } from '../crafting.ts'
import { itemSources, trainerSpells } from '../services.ts'
import { briefCoverage } from './brief-coverage.ts'
import { compactRows } from './compact.ts'
import { readLinks } from './lists.ts'
import { readSources } from './source-overview.ts'

import type { RelationshipArgs } from '../query.ts'
import type { ItemSourcesResult } from '../services.ts'
import type { DatabaseSync } from 'node:sqlite'

export function briefLinks(db: DatabaseSync, args: Omit<RelationshipArgs, 'view'>): object {
  return readLinks(db, { ...args, view: 'brief' })
}

export function briefLessons(db: DatabaseSync, args: Parameters<typeof trainerSpells>[1]): object {
  const { spells, coverage, npc, status, nextCursor } = trainerSpells(db, args)
  return {
    npc: { id: npc.id, name: npc.name ?? undefined },
    status,
    nextCursor,
    coverage: briefCoverage(coverage),
    spells: spells.map(({ spell, lesson, rank, rankNumber, rankEvidence, learns }) => ({
      id: spell.id,
      name: spell.name ?? undefined,
      rank: rank ?? undefined,
      rankNumber: rankNumber ?? undefined,
      rankEvidence,
      learns,
      source: lesson.source,
      locator: lesson.locator ?? undefined
    }))
  }
}

export function briefMaterials(
  db: DatabaseSync,
  args: Parameters<typeof craftingMaterials>[1]
): object {
  const { item, quantity, status, shoppingList, crafts, issues, basis } = craftingMaterials(
    db,
    args
  )
  return {
    item: item.name === null ? { id: item.id } : item,
    quantity,
    status,
    shoppingList,
    issues: issues.length ? issues : undefined,
    recipes: crafts.length
      ? crafts.map(({ spell, casts }) => ({
          id: spell.id,
          source: spell.source,
          locator: spell.locator,
          casts
        }))
      : undefined,
    basis: crafts.length ? basis : undefined
  }
}

function briefSource(
  row: ItemSourcesResult['sources'][number],
  compact: boolean
): Record<string, unknown> {
  const { owner, kind, ownerEvidence } = row
  const origin = {
    kind,
    ...(compact
      ? { ownerType: owner.type, ownerId: owner.id, ownerName: owner.name ?? undefined }
      : { owner: { type: owner.type, id: owner.id, name: owner.name ?? undefined } }),
    source: ownerEvidence.source,
    locator: ownerEvidence.locator ?? undefined
  }
  if (row.method === 'loot') {
    const { objectSpawns, path } = row
    const [step] = path
    return {
      ...origin,
      baseNpc: row.baseNpc && { id: row.baseNpc.id, name: row.baseNpc.name ?? undefined },
      difficulty: row.difficulty,
      objectSpawns: objectSpawns && {
        status: objectSpawns.status,
        truncated: objectSpawns.truncated,
        spawns: objectSpawns.spawns.map(({ source, locator, mapId, modes }) => ({
          source,
          locator: locator ?? undefined,
          mapId: mapId ?? undefined,
          modes: modes.map(({ difficulty, records }) => ({
            difficulty,
            records: records.map((record) => ({
              name: record.name,
              source: record.source,
              locator: record.locator ?? undefined
            }))
          }))
        }))
      },
      ...(compact && path.length === 1
        ? {
            pathSource: step.source,
            pathLocator: step.locator,
            questRequired: step.questRequired ? true : undefined
          }
        : {
            path: path.map(({ source, locator, questRequired }) => ({
              source,
              locator,
              questRequired: questRequired ? true : undefined
            }))
          })
    }
  }
  const { price } = row
  return {
    ...origin,
    relation: row.relation,
    quantity: row.detail.quantity,
    event: row.event,
    stockPath: row.detail.stockPath,
    moneyCopper: price?.moneyCopper ?? undefined,
    buyCount: price?.buyCount ?? undefined,
    extendedCostId: price?.extendedCostId ?? undefined
  }
}

export function briefSources(
  db: DatabaseSync,
  args: Parameters<typeof readSources>[1],
  view: 'brief' | 'compact' = 'brief'
): object {
  const { method, ...rest } = args
  if (method === 'overview') {
    return readSources(db, args)
  }
  const { item, status, nextCursor, coverage, sources } = itemSources(db, {
    ...rest,
    method,
    includeLocations: false
  })
  const rows = sources.map((row) => briefSource(row, view === 'compact'))
  return {
    item: { id: item.id, name: item.name ?? undefined },
    status,
    nextCursor,
    coverage: briefCoverage(coverage),
    sources: view === 'compact' ? compactRows(rows) : rows
  }
}

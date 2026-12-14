import { pointLookup } from './gameplay-location/points-of-interest.ts'
import { spawnLocation } from './gameplay-location/spawn.ts'
import { statement } from './statements.ts'

import type { CatalogRecord } from './catalog-types.ts'
import type { SpawnLocation } from './gameplay-location/spawn.ts'
import type { DatabaseSync } from 'node:sqlite'

interface NpcFacts {
  spawnCount: number
  spawnLimit: number
  spawns: SpawnLocation[]
}

const defaultSpawnLimit = 16

const spawnFields = `r.id, r.source, r.locator,
    json_extract(r.detail, '$.map') AS mapId,
    json_extract(r.detail, '$.areaId') AS areaId,
    json_extract(r.detail, '$.zoneId') AS zoneId,
    json_extract(r.detail, '$.position_x') AS x,
    json_extract(r.detail, '$.position_y') AS y,
    json_extract(r.detail, '$.position_z') AS z,
    json_extract(r.detail, '$.phaseMask') AS phaseMask,
    json_extract(r.detail, '$.spawnMask') AS spawnMask`
const spawnLinks = `FROM links AS l
    JOIN records AS r ON r.type = l.to_type AND r.id = l.to_id
    WHERE l.from_type = 'npc' AND l.from_id = ? AND l.relation = 'spawn' AND l.to_type = 'npc-spawn'`
const directSpawn = `SELECT ${spawnFields} FROM records AS r WHERE r.type = 'npc-spawn' AND r.id = ?`
const npcSpawns = `SELECT DISTINCT ${spawnFields} ${spawnLinks} ORDER BY l.link_id LIMIT ?`
const spawnTotal = `SELECT count(DISTINCT r.id) AS total ${spawnLinks}`
const areaLookup = `SELECT name, source, locator, json_extract(detail, '$.ParentAreaID') AS parentAreaId
  FROM records WHERE type = ? AND id = ?`

export function npcFacts(
  db: DatabaseSync,
  record: Pick<CatalogRecord, 'type' | 'id'>,
  spawnLimit: 1 | typeof defaultSpawnLimit = defaultSpawnLimit
): NpcFacts | undefined {
  if (record.type !== 'npc' && record.type !== 'npc-spawn') {
    return undefined
  }

  const rows =
    record.type === 'npc-spawn'
      ? statement(db, directSpawn).all(record.id)
      : statement(db, npcSpawns).all(record.id, spawnLimit + 1)
  if (rows.length === 0) {
    return { spawnCount: 0, spawnLimit, spawns: [] }
  }
  let spawnCount = rows.length
  if (rows.length > spawnLimit) {
    rows.pop()
    const count = statement(db, spawnTotal).get(record.id)?.total
    spawnCount = typeof count === 'number' ? count : rows.length
  }
  const lookup = statement(db, areaLookup)
  const nearby = pointLookup(db)
  return {
    spawnCount,
    spawnLimit,
    spawns: rows.flatMap((row) => spawnLocation(db, row, lookup, nearby) ?? [])
  }
}

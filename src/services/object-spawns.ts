import { textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { number, text } from './evidence.ts'

import type { Evidence } from './evidence.ts'
import type { DatabaseSync } from 'node:sqlite'

export type DifficultyRecord = Evidence & {
  id: string
  name: string
  maxPlayers: number | null
  message: string | null
}

export interface ObjectSpawns {
  status: 'known' | 'no-recorded-spawn'
  truncated: boolean
  spawns: (Evidence & {
    id: string
    mapId: string | null
    spawnMask: number | null
    modes: { difficulty: number; records: DifficultyRecord[] }[]
  })[]
}

function mapDifficulties(db: DatabaseSync, mapId: string): Map<number, DifficultyRecord[]> {
  const difficulties = new Map<number, DifficultyRecord[]>()
  for (const mode of statement(
    db,
    `
    SELECT id, name, source, locator, json_extract(summary, '$.Difficulty') AS difficulty,
      json_extract(summary, '$.MaxPlayers') AS players,
      json_extract(detail, '$.Message_lang') AS message FROM records
    WHERE type = 'map-difficulty' AND json_extract(summary, '$.MapID') = ?
    ORDER BY id
  `
  ).all(Number(mapId))) {
    const slot = number(mode.difficulty)
    if (slot === null) {
      continue
    }
    const matches = difficulties.get(slot) ?? []
    matches.push({
      id: textColumn(mode, 'id'),
      name: textColumn(mode, 'name'),
      source: textColumn(mode, 'source'),
      locator: textColumn(mode, 'locator'),
      maxPlayers: number(mode.players),
      message: text(mode.message)
    })
    difficulties.set(slot, matches)
  }
  return difficulties
}

export function objectSpawns(
  db: DatabaseSync,
  ownerId: string,
  maps: Map<string, Map<number, DifficultyRecord[]>>
): ObjectSpawns {
  const limit = 4
  const rows = statement(
    db,
    `
    SELECT l.to_id AS id, l.source, coalesce(s.locator,json_extract(l.detail,'$.locator')) AS locator,
      json_extract(s.summary,'$.map') AS map, json_extract(s.summary,'$.spawnMask') AS mask
    FROM links l LEFT JOIN records s ON s.type=l.to_type AND s.id=l.to_id
    WHERE l.from_type='game-object' AND l.from_id=? AND l.relation='spawn'
      AND l.to_type='game-object-spawn' ORDER BY l.link_id LIMIT ?
  `
  ).all(ownerId, limit + 1)
  return {
    status: rows.length ? 'known' : 'no-recorded-spawn',
    truncated: rows.length > limit,
    spawns: rows.slice(0, limit).map((row) => {
      const mapId = row.map === null ? null : String(row.map)
      const spawnMask = number(row.mask)
      let difficulties = mapId === null ? undefined : maps.get(mapId)
      if (mapId !== null && !difficulties) {
        difficulties = mapDifficulties(db, mapId)
        maps.set(mapId, difficulties)
      }
      const modes = []
      for (let bits = spawnMask ?? 0, difficulty = 0; bits > 0; bits >>>= 1, difficulty++) {
        if ((bits & 1) !== 0) {
          modes.push({ difficulty, records: difficulties?.get(difficulty) ?? [] })
        }
      }
      return {
        id: textColumn(row, 'id'),
        source: textColumn(row, 'source'),
        locator: text(row.locator),
        mapId,
        spawnMask,
        modes
      }
    })
  }
}

import { isSnapshot } from '../catalog-provider.ts'
import { statement } from '../statements.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { Row } from '../query-primitives.ts'
import type { DatabaseSync } from 'node:sqlite'

export interface NearbyPointOfInterest extends Pick<
  CatalogRecord,
  'id' | 'name' | 'source' | 'locator'
> {
  areaId: number
  zoneId: number
  distanceYards: number
}

export interface Position {
  x: number
  y: number
  z: number
}

const pointOfInterestRadius = 100
const byCatalog = new WeakMap<DatabaseSync, Map<number, Row[]>>()

export type PointLookup = (
  mapId: number,
  world: Position,
  candidateZones: number[]
) => NearbyPointOfInterest | undefined

export function pointLookup(db: DatabaseSync): PointLookup {
  const maps = byCatalog.get(db) ?? new Map<number, Row[]>()
  if (isSnapshot(db)) {
    byCatalog.set(db, maps)
  }
  return function nearby(mapId, world, candidateZones): NearbyPointOfInterest | undefined {
    let points = maps.get(mapId)
    if (!points) {
      points = pointsForMap(db, mapId)
      maps.set(mapId, points)
    }
    return nearestPoint(points, world, candidateZones)
  }
}

function pointsForMap(db: DatabaseSync, mapId: number): Row[] {
  return statement(
    db,
    `
    SELECT p.id, p.name, p.source, p.locator,
      json_extract(p.detail, '$.AreaID') AS areaId,
      coalesce(nullif(json_extract(a.detail, '$.ParentAreaID'), 0),
        json_extract(p.detail, '$.AreaID')) AS zoneId,
      CAST(json_extract(p.detail, '$.Pos[0]') AS REAL) AS x,
      CAST(json_extract(p.detail, '$.Pos[1]') AS REAL) AS y,
      CAST(json_extract(p.detail, '$.Pos[2]') AS REAL) AS z
    FROM records AS p
    JOIN records AS a ON a.type = 'area'
      AND a.id = CAST(json_extract(p.detail, '$.AreaID') AS TEXT)
    WHERE p.type = 'area-poi'
      AND json_extract(p.detail, '$.ContinentID') = ?
      AND json_extract(a.detail, '$.ContinentID') = ?
      AND trim(p.name) <> '' AND p.name <> 'AreaPOI #' || p.id
    ORDER BY p.id
  `
  ).all(mapId, mapId)
}

function nearestPoint(
  points: Row[],
  world: Position,
  candidateZones: number[]
): NearbyPointOfInterest | undefined {
  let nearest: Row | undefined
  let nearestDistance = Infinity
  for (const point of points) {
    const { x, y, z, zoneId } = point
    if (
      typeof zoneId !== 'number' ||
      !candidateZones.includes(zoneId) ||
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof z !== 'number'
    ) {
      continue
    }
    const distance = (x - world.x) ** 2 + (y - world.y) ** 2 + (z - world.z) ** 2
    if (distance > pointOfInterestRadius ** 2) {
      continue
    }
    if (nearest && zoneId !== nearest.zoneId) {
      return undefined
    }
    if (distance < nearestDistance) {
      nearest = point
      nearestDistance = distance
    }
  }
  if (
    typeof nearest?.id !== 'string' ||
    typeof nearest.name !== 'string' ||
    typeof nearest.source !== 'string' ||
    typeof nearest.locator !== 'string' ||
    typeof nearest.areaId !== 'number' ||
    typeof nearest.zoneId !== 'number'
  ) {
    return undefined
  }
  return {
    id: nearest.id,
    name: nearest.name,
    source: nearest.source,
    locator: nearest.locator,
    areaId: nearest.areaId,
    zoneId: nearest.zoneId,
    distanceYards: Math.round(Math.sqrt(nearestDistance) * 10) / 10
  }
}

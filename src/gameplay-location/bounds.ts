import { finite } from '../shared/values.ts'

import type { Row } from '../query-primitives.ts'
import type { DatabaseSync } from 'node:sqlite'

interface Bounds {
  left: number
  right: number
  top: number
  bottom: number
}

interface MapBounds extends Bounds {
  mapId: number
  zoneId: number
  zoneName: string
  city: boolean
  worldMapAreaId: string
  source: string
  locator: string
  floor?: { id: string; index: number; source: string; locator: string; assumed: true }
}

export interface ZoneMap {
  zoneId: number
  zoneName: string
  xPercent: number
  yPercent: number
  worldMapAreaId: string
  source: string
  locator: string
  floor?: MapBounds['floor']
}

const cityFlags = 0x108
const boundsByCatalog = new WeakMap<DatabaseSync, Map<number, MapBounds[]>>()

function readBounds(row: Row, prefix: string): Bounds | undefined {
  const left = finite(row[`${prefix}left`])
  const right = finite(row[`${prefix}right`])
  const top = finite(row[`${prefix}top`])
  const bottom = finite(row[`${prefix}bottom`])
  return left !== undefined &&
    right !== undefined &&
    left !== right &&
    top !== undefined &&
    bottom !== undefined &&
    top !== bottom
    ? { left, right, top, bottom }
    : undefined
}

function mapBounds(row: Row): MapBounds | undefined {
  if (
    typeof row.mapId !== 'number' ||
    typeof row.zoneId !== 'number' ||
    row.zoneId <= 0 ||
    typeof row.zoneName !== 'string' ||
    typeof row.id !== 'string' ||
    typeof row.source !== 'string' ||
    typeof row.locator !== 'string'
  ) {
    return undefined
  }

  const common = {
    mapId: row.mapId,
    zoneId: row.zoneId,
    zoneName: row.zoneName,
    city: typeof row.flags === 'number' && (row.flags & cityFlags) !== 0,
    worldMapAreaId: row.id,
    source: row.source,
    locator: row.locator
  }
  const area = readBounds(row, '')
  if (area) {
    return { ...common, ...area }
  }
  const floor = readBounds(row, 'floor_')
  if (
    !floor ||
    typeof row.floorId !== 'string' ||
    typeof row.floorIndex !== 'number' ||
    typeof row.floorSource !== 'string' ||
    typeof row.floorLocator !== 'string'
  ) {
    return undefined
  }
  return {
    ...common,
    ...floor,
    floor: {
      id: row.floorId,
      index: row.floorIndex,
      source: row.floorSource,
      locator: row.floorLocator,
      assumed: true
    }
  }
}

function loadMapBounds(db: DatabaseSync): Map<number, MapBounds[]> {
  const rows = db
    .prepare(`
    SELECT w.id, w.source, w.locator,
      json_extract(w.detail, '$.MapID') AS mapId,
      json_extract(w.detail, '$.AreaID') AS zoneId,
      coalesce(a.name, w.name) AS zoneName,
      json_extract(a.detail, '$.Flags') AS flags,
      json_extract(w.detail, '$.LocLeft') AS left,
      json_extract(w.detail, '$.LocRight') AS right,
      json_extract(w.detail, '$.LocTop') AS top,
      json_extract(w.detail, '$.LocBottom') AS bottom,
      f.id AS floorId, f.source AS floorSource, f.locator AS floorLocator,
      json_extract(f.detail, '$.FloorIndex') AS floorIndex,
      json_extract(f.detail, '$.MaxX') AS floor_left,
      json_extract(f.detail, '$.MinX') AS floor_right,
      json_extract(f.detail, '$.MaxY') AS floor_top,
      json_extract(f.detail, '$.MinY') AS floor_bottom
    FROM records AS w
    LEFT JOIN records AS a ON a.type = 'area'
      AND a.id = CAST(json_extract(w.detail, '$.AreaID') AS TEXT)
    LEFT JOIN records AS f ON f.type = 'dungeon-map'
      AND f.id = CAST(json_extract(w.detail, '$.DefaultDungeonFloor') AS TEXT)
      AND json_extract(f.detail, '$.MapID') = json_extract(w.detail, '$.MapID')
    WHERE w.type = 'world-map-area'
    ORDER BY w.id
  `)
    .all()
  const byMap = new Map<number, MapBounds[]>()
  for (const row of rows) {
    const bounds = mapBounds(row)
    if (bounds) {
      const map = byMap.get(bounds.mapId)
      if (map) {
        map.push(bounds)
      } else {
        byMap.set(bounds.mapId, [bounds])
      }
    }
  }
  return byMap
}

export function boundsForMap(db: DatabaseSync, mapId: number): MapBounds[] | undefined {
  let bounds = boundsByCatalog.get(db)
  if (!bounds) {
    bounds = loadMapBounds(db)
    boundsByCatalog.set(db, bounds)
  }
  return bounds.get(mapId)
}

export function project(bounds: MapBounds, x: number, y: number): ZoneMap | undefined {
  const horizontal = (100 * (y - bounds.left)) / (bounds.right - bounds.left)
  const vertical = (100 * (x - bounds.top)) / (bounds.bottom - bounds.top)
  if (horizontal < 0 || horizontal > 100 || vertical < 0 || vertical > 100) {
    return undefined
  }
  return {
    zoneId: bounds.zoneId,
    zoneName: bounds.zoneName,
    xPercent: Math.round(horizontal * 100) / 100,
    yPercent: Math.round(vertical * 100) / 100,
    worldMapAreaId: bounds.worldMapAreaId,
    source: bounds.source,
    locator: bounds.locator,
    floor: bounds.floor
  }
}

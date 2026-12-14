import { finite, optionalText } from '../shared/values.ts'
import { boundsForMap, project } from './bounds.ts'

import type { Row } from '../query-primitives.ts'
import type { ZoneMap } from './bounds.ts'
import type { NearbyPointOfInterest, Position, PointLookup } from './points-of-interest.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'

interface AreaRef {
  id: number
  name?: string
  source?: string
  locator?: string
}

export interface SpawnLocation {
  spawnId: string
  source: string
  locator: string
  map?: AreaRef
  world?: Position
  phaseMask?: number
  spawnMask?: number
  recordedAreaId?: number
  recordedZoneId?: number
  area?: AreaRef
  zone?: AreaRef
  zoneBasis?: 'spawn-zone' | 'area-table'
  zoneMap?: ZoneMap
  estimatedZoneMap?: ZoneMap
  zoneMapInference?: 'single-bound' | 'city-bound' | 'nearby-point-of-interest'
  nearbyPointOfInterest?: NearbyPointOfInterest
  zoneMapStatus: 'recorded-zone' | 'estimated-zone' | 'ambiguous-zone' | 'unavailable'
  zoneMapCandidateCount?: number
  otherZoneMaps?: ZoneMap[]
}

const zoneMapCandidateLimit = 3

function areaRef(id: number, row: Row | undefined): AreaRef {
  return {
    id,
    name: optionalText(row?.name),
    source: optionalText(row?.source),
    locator: optionalText(row?.locator)
  }
}

export function spawnLocation(
  db: DatabaseSync,
  row: Row,
  lookup: StatementSync,
  nearbyPointOfInterest: PointLookup
): SpawnLocation | undefined {
  const { id, source, locator } = row
  if (typeof id !== 'string' || typeof source !== 'string' || typeof locator !== 'string') {
    return undefined
  }
  const mapId = finite(row.mapId)
  const x = finite(row.x)
  const y = finite(row.y)
  const z = finite(row.z)
  const recordedAreaId = finite(row.areaId)
  const recordedZoneId = finite(row.zoneId)
  const areaId = recordedAreaId === 0 ? undefined : recordedAreaId
  const spawnZoneId = recordedZoneId === 0 ? undefined : recordedZoneId
  const areaRow = areaId === undefined ? undefined : lookup.get('area', String(areaId))
  const parentAreaId = finite(areaRow?.parentAreaId)
  const zoneId = spawnZoneId ?? (parentAreaId === 0 ? areaId : parentAreaId)
  const location: SpawnLocation = {
    spawnId: id,
    source,
    locator,
    map: mapId === undefined ? undefined : areaRef(mapId, lookup.get('map', String(mapId))),
    world: x === undefined || y === undefined || z === undefined ? undefined : { x, y, z },
    phaseMask: finite(row.phaseMask),
    spawnMask: finite(row.spawnMask),
    recordedAreaId,
    recordedZoneId,
    area: areaId === undefined ? undefined : areaRef(areaId, areaRow),
    zone: zoneId === undefined ? undefined : areaRef(zoneId, lookup.get('area', String(zoneId))),
    zoneBasis:
      spawnZoneId === undefined ? (zoneId === undefined ? undefined : 'area-table') : 'spawn-zone',
    zoneMapStatus: 'unavailable'
  }
  if (mapId !== undefined && x !== undefined && y !== undefined) {
    const candidates = boundsForMap(db, mapId)?.flatMap((bound) => {
      if (zoneId && bound.zoneId !== zoneId) {
        return []
      }
      const coordinates = project(bound, x, y)
      return coordinates ? [{ city: bound.city, coordinates }] : []
    })
    if (candidates?.length) {
      assignZone(location, mapId, candidates, nearbyPointOfInterest)
    }
  }
  return location
}

function assignZone(
  location: SpawnLocation,
  mapId: number,
  candidates: { city: boolean; coordinates: ZoneMap }[],
  nearbyPointOfInterest: PointLookup
): void {
  const zoneId = location.zone?.id
  let preferred = candidates.length === 1 ? candidates[0] : undefined
  let point: NearbyPointOfInterest | undefined
  if (!preferred && zoneId === undefined) {
    const zones = candidates.map(({ coordinates }) => coordinates.zoneId)
    point = location.world && nearbyPointOfInterest(mapId, location.world, zones)
    const matches = candidates.filter(({ city, coordinates }) =>
      point ? coordinates.zoneId === point.zoneId : city
    )
    preferred = matches.length === 1 ? matches[0] : undefined
  }
  if (zoneId) {
    location.zoneMapStatus = preferred ? 'recorded-zone' : 'ambiguous-zone'
    location.zoneMap = preferred?.coordinates
  } else if (preferred) {
    location.zoneMapStatus = 'estimated-zone'
    location.estimatedZoneMap = preferred.coordinates
    location.zoneMapInference = point
      ? 'nearby-point-of-interest'
      : candidates.length === 1
        ? 'single-bound'
        : 'city-bound'
    location.nearbyPointOfInterest = point
  } else {
    location.zoneMapStatus = 'ambiguous-zone'
  }
  if (candidates.length > 1) {
    location.zoneMapCandidateCount = candidates.length
    location.otherZoneMaps = candidates
      .filter((candidate) => candidate !== preferred)
      .slice(0, zoneMapCandidateLimit)
      .map(({ coordinates }) => coordinates)
  }
}

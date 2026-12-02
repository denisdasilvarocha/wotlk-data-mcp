import type { CatalogRecord } from './catalog-types.ts'
import type { Row } from './query-primitives.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'

interface MapBounds {
  mapId: number
  zoneId: number
  zoneName: string
  city: boolean
  left: number
  right: number
  top: number
  bottom: number
  worldMapAreaId: string
  source: string
  locator: string
  floor?: { id: string; index: number; source: string; locator: string; assumed: true }
}

interface AreaRef {
  id: number
  name?: string
  source?: string
  locator?: string
}

interface ZoneMap {
  zoneId: number
  zoneName: string
  xPercent: number
  yPercent: number
  worldMapAreaId: string
  source: string
  locator: string
  floor?: MapBounds['floor']
}

interface NearbyPointOfInterest {
  id: string
  name: string
  source: string
  locator: string
  areaId: number
  zoneId: number
  distanceYards: number
}

interface SpawnLocation {
  spawnId: string
  source: string
  locator: string
  map?: AreaRef
  world?: { x: number; y: number; z: number }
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

interface NpcFacts {
  spawnCount: number
  spawnLimit: number
  spawns: SpawnLocation[]
}

const defaultSpawnLimit = 16
const zoneMapCandidateLimit = 3
const cityFlags = 0x108
const pointOfInterestRadius = 100
const boundsByCatalog = new WeakMap<DatabaseSync, Map<number, MapBounds[]>>()

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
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
  const left = finite(row.left)
  const right = finite(row.right)
  const top = finite(row.top)
  const bottom = finite(row.bottom)
  if (
    left !== undefined &&
    right !== undefined &&
    left !== right &&
    top !== undefined &&
    bottom !== undefined &&
    top !== bottom
  ) {
    return { ...common, left, right, top, bottom }
  }

  const floorLeft = finite(row.floorLeft)
  const floorRight = finite(row.floorRight)
  const floorTop = finite(row.floorTop)
  const floorBottom = finite(row.floorBottom)
  if (
    floorLeft === undefined ||
    floorRight === undefined ||
    floorLeft === floorRight ||
    floorTop === undefined ||
    floorBottom === undefined ||
    floorTop === floorBottom ||
    typeof row.floorId !== 'string' ||
    typeof row.floorIndex !== 'number' ||
    typeof row.floorSource !== 'string' ||
    typeof row.floorLocator !== 'string'
  ) {
    return undefined
  }

  return {
    ...common,
    left: floorLeft,
    right: floorRight,
    top: floorTop,
    bottom: floorBottom,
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
      json_extract(f.detail, '$.MaxX') AS floorLeft,
      json_extract(f.detail, '$.MinX') AS floorRight,
      json_extract(f.detail, '$.MaxY') AS floorTop,
      json_extract(f.detail, '$.MinY') AS floorBottom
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

function boundsForMap(db: DatabaseSync, mapId: number): MapBounds[] | undefined {
  let bounds = boundsByCatalog.get(db)
  if (!bounds) {
    bounds = loadMapBounds(db)
    boundsByCatalog.set(db, bounds)
  }
  return bounds.get(mapId)
}

function areaRef(id: number, row: Row | undefined): AreaRef {
  return {
    id,
    name: typeof row?.name === 'string' ? row.name : undefined,
    source: typeof row?.source === 'string' ? row.source : undefined,
    locator: typeof row?.locator === 'string' ? row.locator : undefined
  }
}

function project(bounds: MapBounds, x: number, y: number): ZoneMap | undefined {
  // TrinityCore 3.3.5 Map2ZoneCoordinates swaps the world axes for the client map.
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

function nearbyPointOfInterest(
  lookup: StatementSync,
  mapId: number,
  world: NonNullable<SpawnLocation['world']>,
  candidateZones: number[]
): NearbyPointOfInterest | undefined {
  const rows = lookup.all({
    mapId,
    ...world,
    zones: JSON.stringify(candidateZones),
    squaredRadius: pointOfInterestRadius ** 2
  })
  const [nearest] = rows
  if (
    typeof nearest?.id !== 'string' ||
    typeof nearest.name !== 'string' ||
    typeof nearest.source !== 'string' ||
    typeof nearest.locator !== 'string' ||
    typeof nearest.areaId !== 'number' ||
    typeof nearest.zoneId !== 'number' ||
    typeof nearest.squaredDistance !== 'number' ||
    rows.some(({ zoneId }) => zoneId !== nearest.zoneId)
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
    distanceYards: Math.round(Math.sqrt(nearest.squaredDistance) * 10) / 10
  }
}

function spawnLocation(
  db: DatabaseSync,
  row: Row,
  lookup: StatementSync,
  pointsOfInterest: StatementSync
): SpawnLocation | undefined {
  if (
    typeof row.id !== 'string' ||
    typeof row.source !== 'string' ||
    typeof row.locator !== 'string'
  ) {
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
    spawnId: row.id,
    source: row.source,
    locator: row.locator,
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
  if (mapId === undefined || x === undefined || y === undefined) {
    return location
  }

  const candidates = boundsForMap(db, mapId)?.flatMap((bound) => {
    if (zoneId && bound.zoneId !== zoneId) {
      return []
    }
    const coordinates = project(bound, x, y)
    return coordinates ? [{ city: bound.city, coordinates }] : []
  })
  if (!candidates?.length) {
    return location
  }

  const point =
    zoneId === undefined && candidates.length > 1 && location.world
      ? nearbyPointOfInterest(
          pointsOfInterest,
          mapId,
          location.world,
          candidates.map(({ coordinates }) => coordinates.zoneId)
        )
      : undefined
  // A POI identifies a zone, not which of that zone's overlapping bounds applies.
  const matches = point
    ? candidates.filter(({ coordinates }) => coordinates.zoneId === point.zoneId)
    : zoneId === undefined
      ? candidates.filter(({ city }) => city)
      : []
  const preferred =
    candidates.length === 1 ? candidates[0] : matches.length === 1 ? matches[0] : undefined
  location.zoneMapStatus = preferred
    ? zoneId
      ? 'recorded-zone'
      : 'estimated-zone'
    : 'ambiguous-zone'
  if (zoneId) {
    location.zoneMap = preferred?.coordinates
  } else if (preferred) {
    location.estimatedZoneMap = preferred.coordinates
    location.zoneMapInference = point
      ? 'nearby-point-of-interest'
      : candidates.length === 1
        ? 'single-bound'
        : 'city-bound'
    location.nearbyPointOfInterest = point
  }
  if (candidates.length > 1) {
    location.zoneMapCandidateCount = candidates.length
    location.otherZoneMaps = candidates
      .filter((candidate) => candidate !== preferred)
      .slice(0, zoneMapCandidateLimit)
      .map(({ coordinates }) => coordinates)
  }
  return location
}

export function npcFacts(
  db: DatabaseSync,
  record: Pick<CatalogRecord, 'type' | 'id'>,
  spawnLimit: 1 | typeof defaultSpawnLimit = defaultSpawnLimit
): NpcFacts | undefined {
  if (record.type !== 'npc' && record.type !== 'npc-spawn') {
    return undefined
  }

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
  const rows =
    record.type === 'npc-spawn'
      ? db
          .prepare(
            `SELECT ${spawnFields} FROM records AS r WHERE r.type = 'npc-spawn' AND r.id = ?`
          )
          .all(record.id)
      : db
          .prepare(`SELECT DISTINCT ${spawnFields} ${spawnLinks} ORDER BY l.link_id LIMIT ?`)
          .all(record.id, spawnLimit + 1)
  if (rows.length === 0) {
    return { spawnCount: 0, spawnLimit, spawns: [] }
  }

  const count =
    rows.length > spawnLimit
      ? db.prepare(`SELECT count(DISTINCT r.id) AS total ${spawnLinks}`).get(record.id)?.total
      : rows.length
  if (rows.length > spawnLimit) {
    rows.pop()
  }
  const lookup = db.prepare(`
    SELECT name, source, locator, json_extract(detail, '$.ParentAreaID') AS parentAreaId
    FROM records
    WHERE type = ? AND id = ?
  `)
  const pointsOfInterest = db.prepare(`
    WITH points AS (
      SELECT p.id, p.name, p.source, p.locator,
        json_extract(p.detail, '$.AreaID') AS areaId,
        coalesce(nullif(json_extract(a.detail, '$.ParentAreaID'), 0),
          json_extract(p.detail, '$.AreaID')) AS zoneId,
        json_extract(p.detail, '$.Pos[0]') - $x AS dx,
        json_extract(p.detail, '$.Pos[1]') - $y AS dy,
        json_extract(p.detail, '$.Pos[2]') - $z AS dz
      FROM records AS p
      JOIN records AS a ON a.type = 'area'
        AND a.id = CAST(json_extract(p.detail, '$.AreaID') AS TEXT)
      WHERE p.type = 'area-poi'
        AND json_extract(p.detail, '$.ContinentID') = $mapId
        AND json_extract(a.detail, '$.ContinentID') = $mapId
        AND trim(p.name) <> '' AND p.name <> 'AreaPOI #' || p.id
    ), distances AS (
      SELECT *, dx * dx + dy * dy + dz * dz AS squaredDistance
      FROM points
      WHERE zoneId IN (SELECT value FROM json_each($zones))
    )
    SELECT * FROM distances
    WHERE squaredDistance <= $squaredRadius
    ORDER BY squaredDistance, id
  `)
  return {
    spawnCount: typeof count === 'number' ? count : rows.length,
    spawnLimit,
    spawns: rows.flatMap((row) => spawnLocation(db, row, lookup, pointsOfInterest) ?? [])
  }
}

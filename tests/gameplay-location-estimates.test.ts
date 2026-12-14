import { npcFacts } from '../src/gameplay-location.ts'
import { detail } from '../src/query.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { bounds, dbc, npcFixture, position } from './fixtures/gameplay.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

const unrecorded = { ...position, guid: 24, zoneId: 0, areaId: 0 }

describe('NPC gameplay locations', () => {
  it('keeps overlapping estimates separate from recorded locations', () => {
    using db = new DatabaseSync(':memory:')
    const { writer, record } = npcFixture(db)
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '40', 'Westfall')
    bounds(writer, '14', 'Durotar', 1)
    createWorldRowWriter(writer)('creature', unrecorded)

    const location = npcFacts(db, record)?.spawns[0]
    expect(location?.estimatedZoneMap).toBeUndefined()
    expect(location).toMatchObject({
      zone: undefined,
      zoneMapStatus: 'ambiguous-zone',
      zoneMapCandidateCount: 2,
      otherZoneMaps: [{ zoneName: 'Elwynn', xPercent: 20, yPercent: 75 }, { zoneName: 'Westfall' }]
    })
  })

  it('uses a nearby same-map point of interest to distinguish overlapping bounds', () => {
    using db = new DatabaseSync(':memory:')
    const { writer, record } = npcFixture(db)
    dbc(writer, 'area', '87', 'Goldshire', { ParentAreaID: 12, ContinentID: 0 })
    dbc(writer, 'area', '40', 'Westfall', { ParentAreaID: 0, ContinentID: 0 })
    dbc(writer, 'area', '14', 'Durotar', { ParentAreaID: 0, ContinentID: 1 })
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '40', 'Westfall')
    dbc(writer, 'area-poi', '7', 'Goldshire', { AreaID: 87, ContinentID: 0, Pos: [103, 804, 55] })
    dbc(writer, 'area-poi', '8', 'Nearby in another map', {
      AreaID: 14,
      ContinentID: 1,
      Pos: [100, 800, 55]
    })
    dbc(writer, 'area-poi', '9', 'Westfall point', {
      AreaID: 40,
      ContinentID: 0,
      Pos: [100, 800, 170]
    })
    createWorldRowWriter(writer)('creature', unrecorded)

    expect(npcFacts(db, record)?.spawns[0]).toMatchObject({
      zone: undefined,
      zoneMapStatus: 'estimated-zone',
      zoneMapInference: 'nearby-point-of-interest',
      nearbyPointOfInterest: {
        id: '7',
        name: 'Goldshire',
        zoneId: 12,
        areaId: 87,
        distanceYards: 5,
        source: 'dbc:area-poi'
      },
      estimatedZoneMap: { zoneId: 12, xPercent: 20, yPercent: 75 },
      otherZoneMaps: [{ zoneId: 40 }]
    })
    dbc(writer, 'area-poi', '10', 'Other close zone', {
      AreaID: 40,
      ContinentID: 0,
      Pos: [102, 802, 55]
    })
    expect(npcFacts(db, record)?.spawns[0]?.zoneMapStatus).toBe('ambiguous-zone')
  })

  it('leaves projections ambiguous when a nearby point of interest matches multiple bounds', () => {
    using db = new DatabaseSync(':memory:')
    const { writer, record } = npcFixture(db)
    dbc(writer, 'area', '12', 'Elwynn', { ParentAreaID: 0, ContinentID: 0 })
    dbc(writer, 'area', '1519', 'Stormwind', { ParentAreaID: 0, ContinentID: 0, Flags: 0x108 })
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '1519', 'Stormwind')
    dbc(writer, 'world-map-area', '13', 'Elwynn alternate', {
      MapID: 0,
      AreaID: 12,
      LocLeft: 900,
      LocRight: 0,
      LocTop: 300,
      LocBottom: 0
    })
    dbc(writer, 'area-poi', '7', 'Goldshire', { AreaID: 12, ContinentID: 0, Pos: [103, 804, 55] })
    createWorldRowWriter(writer)('creature', unrecorded)

    const location = npcFacts(db, record)?.spawns[0]
    expect(location).toMatchObject({
      zone: undefined,
      zoneMapStatus: 'ambiguous-zone',
      zoneMapCandidateCount: 3,
      otherZoneMaps: [
        { zoneId: 12, worldMapAreaId: '12' },
        { zoneId: 12, worldMapAreaId: '13' },
        { zoneId: 1519, worldMapAreaId: '1519' }
      ]
    })
    expect(location?.zoneMapInference).toBeUndefined()
    expect(location?.estimatedZoneMap).toBeUndefined()
  })

  it('estimates a city map with a documented default floor and limits large spawn lists', () => {
    using db = new DatabaseSync(':memory:')
    const { writer, record } = npcFixture(db)
    dbc(writer, 'area', '4395', 'Dalaran', { Flags: 0x8 })
    dbc(writer, 'world-map-area', '504', 'Dalaran', {
      MapID: 571,
      AreaID: 4395,
      LocLeft: 0,
      LocRight: 0,
      LocTop: 0,
      LocBottom: 0,
      DefaultDungeonFloor: 27
    })
    dbc(writer, 'dungeon-map', '27', 'Dalaran city floor', {
      MapID: 571,
      FloorIndex: 1,
      MinX: 0,
      MaxX: 1000,
      MinY: 0,
      MaxY: 400
    })
    bounds(writer, '2817', 'Crystalsong Forest', 571)
    const spawn = createWorldRowWriter(writer)
    for (let guid = 1; guid <= 25; guid += 1) {
      spawn('creature', { ...unrecorded, guid, map: 571 })
    }

    const facts = npcFacts(db, record)
    expect(facts?.spawnCount).toBe(25)
    expect(facts?.spawns).toHaveLength(16)
    const sample = npcFacts(db, record, 1)
    expect(sample?.spawnCount).toBe(25)
    expect(sample?.spawns).toEqual(facts?.spawns.slice(0, 1))
    expect(facts?.spawns[0]).toMatchObject({
      zone: undefined,
      zoneMapStatus: 'estimated-zone',
      zoneMapInference: 'city-bound',
      estimatedZoneMap: {
        zoneId: 4395,
        zoneName: 'Dalaran',
        xPercent: 20,
        yPercent: 75,
        worldMapAreaId: '504',
        floor: { id: '27', index: 1, source: 'dbc:dungeon-map', assumed: true }
      },
      otherZoneMaps: [{ zoneName: 'Crystalsong Forest' }]
    })
    dbc(writer, 'area', '4560', 'The Underbelly', { ParentAreaID: 4395 })
    spawn('creature', {
      ...position,
      guid: 100,
      map: 571,
      zoneId: 4395,
      areaId: 4560,
      position_z: 5
    })
    const direct = detail(db, { type: 'npc-spawn', id: '100', view: 'full' }).record
    expect(direct && npcFacts(db, direct)?.spawns[0]).toMatchObject({
      area: { name: 'The Underbelly' },
      zone: { name: 'Dalaran' },
      zoneBasis: 'spawn-zone',
      zoneMap: { floor: { id: '27', index: 1, assumed: true } }
    })
  })
})

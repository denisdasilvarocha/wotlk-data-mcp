import { npcFacts } from '../src/gameplay-location.ts'
import { detail } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { bounds, dbc, npcFixture, position } from './fixtures/gameplay.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

describe('NPC gameplay locations', () => {
  it('prefers the recorded area hierarchy and projects coordinates on map zero', () => {
    using db = new DatabaseSync(':memory:')
    const { writer, record } = npcFixture(db)
    dbc(writer, 'map', '0', 'Eastern Kingdoms', {})
    dbc(writer, 'area', '12', 'Elwynn Forest', { ParentAreaID: 0 })
    dbc(writer, 'area', '87', 'Goldshire', { ParentAreaID: 12 })
    dbc(writer, 'area', '1519', 'Stormwind City', { Flags: 0x100 })
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '1519', 'Stormwind')
    const spawn = createWorldRowWriter(writer)
    spawn('creature', { ...position, guid: 24, zoneId: 0, areaId: 87, phaseMask: 1, spawnMask: 3 })
    spawn('creature', { ...position, guid: 25, zoneId: 12, areaId: 87 })

    expect(npcFacts(db, record)).toMatchObject({
      spawnCount: 2,
      spawns: [
        {
          spawnId: '24',
          source: 'tdb:creature',
          locator: 'creature[guid=24]',
          map: { id: 0, name: 'Eastern Kingdoms' },
          world: { x: 100, y: 800, z: 55 },
          recordedAreaId: 87,
          recordedZoneId: 0,
          phaseMask: 1,
          spawnMask: 3,
          area: { id: 87, name: 'Goldshire' },
          zone: { id: 12, name: 'Elwynn Forest' },
          zoneBasis: 'area-table',
          zoneMap: { xPercent: 20, yPercent: 75, worldMapAreaId: '12', zoneId: 12 },
          zoneMapStatus: 'recorded-zone'
        },
        { spawnId: '25', recordedZoneId: 12, zone: { id: 12 }, zoneBasis: 'spawn-zone' }
      ]
    })
    const direct = detail(db, { type: 'npc-spawn', id: '25', view: 'full' }).record
    expect(direct && npcFacts(db, direct)).toMatchObject({
      spawnCount: 1,
      spawns: [{ spawnId: '25' }]
    })
  })

  it('skips projection without coordinates and distinguishes bounds on different maps', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const spawn = createWorldRowWriter(writer)
    spawn('creature', { guid: 23, id: 1, map: 0 })
    expect(npcFacts(db, { type: 'npc-spawn', id: '23' })?.spawns).toMatchObject([
      { spawnId: '23', zoneMapStatus: 'unavailable' }
    ])

    bounds(writer, '12', 'Elwynn', 0)
    bounds(writer, '14', 'Durotar', 1)
    for (const [guid, map, zoneId] of [
      [24, 0, 12],
      [25, 1, 14]
    ]) {
      spawn('creature', { ...position, guid, map })
      expect(npcFacts(db, { type: 'npc-spawn', id: String(guid) })?.spawns).toMatchObject([
        { zoneMapStatus: 'estimated-zone', estimatedZoneMap: { zoneId } }
      ])
    }
  })

  it('projects the Kendor spawn into Stormwind rather than treating the zone as recorded', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    dbc(writer, 'area', '1519', 'Stormwind City', { Flags: 2097464 })
    dbc(writer, 'area', '12', 'Elwynn Forest', { Flags: 64 })
    dbc(writer, 'world-map-area', '301', 'Stormwind', {
      MapID: 0,
      AreaID: 1519,
      LocLeft: 1722.9166259765625,
      LocRight: -14.583333015441895,
      LocTop: -7995.8330078125,
      LocBottom: -9154.166015625
    })
    dbc(writer, 'world-map-area', '30', 'Elwynn', {
      MapID: 0,
      AreaID: 12,
      LocLeft: 1535.4166259765625,
      LocRight: -1935.4166259765625,
      LocTop: -7939.5830078125,
      LocBottom: -10254.166015625
    })
    createWorldRowWriter(writer)('creature', {
      guid: 79754,
      id: 340,
      map: 0,
      zoneId: 0,
      areaId: 0,
      position_x: -8606.15,
      position_y: 376.913,
      position_z: 110.28
    })

    expect(npcFacts(db, { type: 'npc', id: '340' }, 1)).toMatchObject({
      spawnCount: 1,
      spawnLimit: 1,
      spawns: [
        {
          spawnId: '79754',
          locator: 'creature[guid=79754]',
          zone: undefined,
          zoneMapStatus: 'estimated-zone',
          zoneMapInference: 'city-bound',
          estimatedZoneMap: {
            zoneId: 1519,
            xPercent: 77.47,
            yPercent: 52.69,
            worldMapAreaId: '301'
          },
          otherZoneMaps: [{ zoneId: 12 }]
        }
      ]
    })
  })
})

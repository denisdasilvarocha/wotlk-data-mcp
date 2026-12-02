import { npcFacts } from '../src/gameplay-location.ts'
import { spellFacts } from '../src/gameplay-spell.ts'
import { detail } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

import type { CatalogWriter, CatalogRecord } from '../src/catalog-types.ts'

function dbc(
  writer: CatalogWriter,
  type: string,
  id: string,
  name: string,
  fields: CatalogRecord['detail']
): CatalogRecord {
  const record = { type, id, name, source: `dbc:${type}`, locator: `${type}#${id}`, detail: fields }
  writer.record(record)
  return record
}

function npc(writer: CatalogWriter): CatalogRecord {
  const record = {
    type: 'npc',
    id: '1',
    name: 'Test NPC',
    source: 'tdb:creature_template',
    locator: 'creature_template[entry=1]'
  }
  writer.record(record)
  return record
}

function bounds(writer: CatalogWriter, id: string, zone: string, mapId = 0): void {
  dbc(writer, 'world-map-area', id, zone, {
    MapID: mapId,
    AreaID: Number(id),
    LocLeft: 1000,
    LocRight: 0,
    LocTop: 400,
    LocBottom: 0
  })
}

describe('NPC gameplay locations', () => {
  it('prefers the recorded area hierarchy and projects coordinates on map zero', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const record = npc(writer)
    dbc(writer, 'map', '0', 'Eastern Kingdoms', {})
    dbc(writer, 'area', '12', 'Elwynn Forest', { ParentAreaID: 0 })
    dbc(writer, 'area', '87', 'Goldshire', { ParentAreaID: 12 })
    dbc(writer, 'area', '1519', 'Stormwind City', { Flags: 0x100 })
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '1519', 'Stormwind')
    const spawn = createWorldRowWriter(writer)
    const position = { id: 1, map: 0, position_x: 100, position_y: 800, position_z: 55 }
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
      spawn('creature', { guid, id: 1, map, position_x: 100, position_y: 800, position_z: 55 })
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

  it('keeps overlapping estimates separate from recorded locations', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const record = npc(writer)
    bounds(writer, '12', 'Elwynn')
    bounds(writer, '40', 'Westfall')
    bounds(writer, '14', 'Durotar', 1)
    const spawn = createWorldRowWriter(writer)
    spawn('creature', {
      guid: 24,
      id: 1,
      map: 0,
      zoneId: 0,
      areaId: 0,
      position_x: 100,
      position_y: 800,
      position_z: 55
    })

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
    const writer = createWriter(db)
    const record = npc(writer)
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
    const spawn = createWorldRowWriter(writer)
    spawn('creature', {
      guid: 24,
      id: 1,
      map: 0,
      zoneId: 0,
      areaId: 0,
      position_x: 100,
      position_y: 800,
      position_z: 55
    })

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
    const writer = createWriter(db)
    const record = npc(writer)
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
    const spawn = createWorldRowWriter(writer)
    spawn('creature', {
      guid: 24,
      id: 1,
      map: 0,
      zoneId: 0,
      areaId: 0,
      position_x: 100,
      position_y: 800,
      position_z: 55
    })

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
    const writer = createWriter(db)
    const record = npc(writer)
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
      spawn('creature', {
        guid,
        id: 1,
        map: 571,
        zoneId: 0,
        areaId: 0,
        position_x: 100,
        position_y: 800,
        position_z: 55
      })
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
      guid: 100,
      id: 1,
      map: 571,
      zoneId: 4395,
      areaId: 4560,
      position_x: 100,
      position_y: 800,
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

describe('spell gameplay durations', () => {
  it('keeps the triggered stun and tooltip reference separate from the parent spell', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const charge = dbc(writer, 'spell', '100', 'Charge', {
      DurationIndex: 0,
      CastingTimeIndex: 65,
      NameSubtext_lang: 'Rank 1',
      Effect: [96, 36, 64],
      EffectAura: [0, 0, 0],
      EffectTriggerSpell: [0, 97, 7922],
      Description_lang: 'Charges the target for $7922d. An unrelated effect does $7923s1 damage.',
      AuraDescription_lang: 'Forbearance lasts for $/2;25771d.'
    })
    const stun = dbc(writer, 'spell', '7922', 'Charge Stun', {
      DurationIndex: 65,
      Effect: [6, 0, 0],
      EffectAura: [12, 0, 0],
      Description_lang: 'Stuns for $7922d.'
    })
    dbc(writer, 'spell-duration', '65', 'SpellDuration #65', {
      Duration: 1500,
      DurationPerLevel: 0,
      MaxDuration: 1500
    })
    dbc(writer, 'spell', '25771', 'Forbearance', { DurationIndex: 11 })

    expect(spellFacts(db, charge)).toMatchObject({
      spellId: '100',
      name: 'Charge',
      rank: 'Rank 1',
      duration: { kind: 'none', index: 0 },
      durationReferenceCount: 2,
      effects: [
        { slot: 1, name: 'charge' },
        { slot: 2, name: 'learn spell' },
        { slot: 3, triggerSpellId: '7922' }
      ],
      durationReferences: [
        {
          spellId: '7922',
          name: 'Charge Stun',
          effectTriggerSlots: [3],
          tooltipDuration: true,
          duration: { kind: 'fixed', seconds: 1.5, index: 65, locator: 'spell-duration#65' }
        },
        {
          spellId: '25771',
          name: 'Forbearance',
          effectTriggerSlots: [],
          tooltipDuration: true,
          duration: { kind: 'unavailable', index: 11 }
        }
      ]
    })
    expect(spellFacts(db, stun)).toMatchObject({
      durationReferenceCount: 0,
      effects: [{ slot: 1, name: 'apply aura', aura: { id: 12, name: 'stun' } }]
    })
  })

  it('preserves scaling, indefinite durations, and contradictory DBC fields', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    dbc(writer, 'spell-duration', '285', 'Scaled', {
      Duration: 1000,
      DurationPerLevel: 0,
      MaxDuration: 6000
    })
    dbc(writer, 'spell-duration', '21', 'Infinite', {
      Duration: -1,
      DurationPerLevel: 0,
      MaxDuration: -1
    })
    dbc(writer, 'spell-duration', '2', 'Inconsistent', {
      Duration: 300000010,
      DurationPerLevel: 200,
      MaxDuration: 30000
    })
    const scaled = dbc(writer, 'spell', '8643', 'Kidney Shot', {
      DurationIndex: 285,
      AttributesEx: 0x400000
    })
    const infinite = dbc(writer, 'spell', '5215', 'Prowl', { DurationIndex: 21 })
    const inconsistent = dbc(writer, 'spell', '5', 'Contradictory data', { DurationIndex: 2 })

    expect(spellFacts(db, scaled)?.duration).toMatchObject({
      kind: 'scaled',
      baseSeconds: 1,
      maxSeconds: 6,
      perLevelSeconds: 0,
      comboPointSeconds: [
        { points: 1, seconds: 2 },
        { points: 2, seconds: 3 },
        { points: 3, seconds: 4 },
        { points: 4, seconds: 5 },
        { points: 5, seconds: 6 }
      ]
    })
    expect(spellFacts(db, infinite)?.duration).toMatchObject({ kind: 'infinite', index: 21 })
    expect(spellFacts(db, inconsistent)?.duration).toMatchObject({
      kind: 'inconsistent',
      baseSeconds: 300000.01,
      maxSeconds: 30,
      perLevelSeconds: 0.2
    })
  })
})

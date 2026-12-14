import { npcFacts } from '../src/gameplay-location.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { bounds, dbc, npcFixture, position } from './fixtures/gameplay.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vite-plus/test'

it('resolves each spawn independently, breaking equal distances by ID within 100 yards', () => {
  using db = new DatabaseSync(':memory:')
  const { writer, record } = npcFixture(db)
  bounds(writer, '12', 'Elwynn')
  bounds(writer, '40', 'Westfall')
  dbc(writer, 'area', '12', 'Elwynn', { ParentAreaID: 0, ContinentID: 0 })
  const point = { AreaID: 12, ContinentID: 0 }
  dbc(writer, 'area-poi', '2', 'East', { ...point, Pos: [100, 900, 55] })
  dbc(writer, 'area-poi', '10', 'West', { ...point, Pos: [100, 700, 55] })
  const spawn = createWorldRowWriter(writer)
  spawn('creature', { ...position, guid: 1 })
  spawn('creature', { ...position, guid: 2, position_y: 901 })
  spawn('creature', { ...position, guid: 3, position_z: 56 })

  expect(npcFacts(db, record)?.spawns).toMatchObject([
    { nearbyPointOfInterest: { id: '10', distanceYards: 100 } },
    { nearbyPointOfInterest: { id: '2', distanceYards: 1 } },
    { zoneMapStatus: 'ambiguous-zone' }
  ])
})

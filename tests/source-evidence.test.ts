import { itemSources } from '../src/services.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('resolves each set spawn bit against its own map, without treating missing rows as exclusions', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 1, name: 'Prize' })
  for (const entry of [10, 11]) {
    write('gameobject_template', { entry, name: 'Chest', type: 3, Data1: 12 })
  }
  write('gameobject_loot_template', {
    Entry: 12,
    Item: 1,
    Reference: 0,
    Chance: 100,
    GroupId: 0,
    MinCount: 1,
    MaxCount: 1
  })
  for (const guid of [20, 21, 22, 23, 24]) {
    write('gameobject', { guid, id: 10, map: 631, spawnMask: 10 })
  }
  for (const [id, map] of [
    [486, 631],
    [999, 632]
  ]) {
    writer.record({
      type: 'map-difficulty',
      id: String(id),
      name: '25-player',
      source: 'dbc:MapDifficulty.dbc',
      locator: `fixture#row=${id - 324}`,
      summary: { MapID: map, Difficulty: 1, MaxPlayers: 25 }
    })
  }
  const { sources } = itemSources(db, { id: '1' })
  const placed = sources.find(({ owner }) => owner.id === '10')?.objectSpawns
  expect(placed?.truncated).toBe(true)
  expect(placed?.spawns).toHaveLength(4)
  expect(placed?.spawns[0]).toMatchObject({
    id: '20',
    mapId: '631',
    spawnMask: 10,
    locator: 'gameobject[guid=20]',
    modes: [
      { difficulty: 1, records: [{ id: '486', maxPlayers: 25, locator: 'fixture#row=162' }] },
      { difficulty: 3, records: [] }
    ]
  })
  expect(sources.find(({ owner }) => owner.id === '11')?.objectSpawns).toEqual({
    status: 'no-recorded-spawn',
    truncated: false,
    spawns: []
  })
})

test('separates ordinary money, token-only, mixed, and unresolved vendor costs', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 41596, name: "Dalaran Jewelcrafter's Token" })
  writer.record({
    type: 'item-extended-cost',
    id: '2436',
    name: 'Cost',
    source: 'dbc:ItemExtendedCost.dbc',
    locator: 'ItemExtendedCost.dbc#row=421',
    detail: {
      ItemID: [41596, 0, 777],
      ItemCount: [4, 0, 1],
      HonorPoints: 50,
      ArenaPoints: 60,
      ArenaBracket: 2,
      RequiredArenaRating: 100,
      ItemPurchaseGroup: 8
    }
  })
  for (const [id, flags, cost, copper] of [
    [1, 0, 0, 300],
    [2, 0, 2436, 0],
    [3, 4, 2436, 300],
    [4, 4, 999, 300]
  ]) {
    write('item_template', {
      entry: id,
      name: 'Design',
      BuyPrice: 300,
      FlagsExtra: flags,
      BuyCount: 1
    })
    write('npc_vendor', { entry: 5, item: id, ExtendedCost: cost })
    const [source] = itemSources(db, { id: String(id), method: 'vendor' }).sources
    expect(source).toMatchObject({
      price: {
        extendedCostId: cost,
        moneyCopper: copper,
        baseBuyPriceCopper: 300,
        extendedCost:
          cost === 2436
            ? {
                id: '2436',
                locator: 'ItemExtendedCost.dbc#row=421',
                honorPoints: 50,
                arenaPoints: 60,
                arenaBracket: 2,
                requiredArenaRating: 100,
                itemPurchaseGroup: 8,
                items: [
                  { id: '41596', name: "Dalaran Jewelcrafter's Token", count: 4 },
                  { id: '777', name: null, evidence: null, count: 1 }
                ]
              }
            : null
      }
    })
  }
})

test('attaches event and exact spawn evidence to event-only stock, even without an NPC template link', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 5, name: 'Seasonal Prize', BuyPrice: 300, FlagsExtra: 4 })
  write('creature_template', { entry: 6, name: 'Merchant' })
  write('creature', { guid: 7, id: 6, map: 1 })
  write('creature', { guid: 8, id: 6, map: 2, position_x: 10, position_y: 20, position_z: 30 })
  write('creature', { guid: 9, map: 3 })
  write('game_event', { eventEntry: 10, description: 'Fair' })
  write('game_event_npc_vendor', {
    eventEntry: 10,
    guid: 8,
    item: 5,
    ExtendedCost: 24,
    maxcount: 2,
    incrtime: 90
  })
  write('game_event_npc_vendor', { eventEntry: 10, guid: 9, item: 5, ExtendedCost: 0 })
  writer.record({
    type: 'item-extended-cost',
    id: '24',
    name: 'Fair Cost',
    source: 'dbc:ItemExtendedCost.dbc',
    locator: 'ItemExtendedCost:24',
    detail: { HonorPoints: 50 }
  })

  const request = { id: '5', method: 'vendor', limit: 1 } as const
  const first = itemSources(db, request)
  expect(first.status).toBe('known')
  expect(first.nextCursor).toBeDefined()
  expect(first.sources).toMatchObject([
    {
      kind: 'event-vendor',
      owner: { type: 'npc', id: '6', name: 'Merchant' },
      ownerEvidence: {
        source: 'tdb:game_event_npc_vendor',
        locator: 'game_event_npc_vendor[guid=8,item=5]'
      },
      event: {
        type: 'world-event',
        id: '10',
        name: 'Fair',
        evidence: { locator: 'game_event[eventEntry=10]' }
      },
      detail: { eventId: '10', stockId: '8:5', spawnId: '8', maxCount: 2, restockSeconds: 90 },
      location: {
        spawnCount: 1,
        spawns: [
          {
            spawnId: '8',
            locator: 'creature[guid=8]',
            map: { id: 2 },
            world: { x: 10, y: 20, z: 30 }
          }
        ]
      },
      price: { moneyCopper: 300, extendedCost: { id: '24', honorPoints: 50 } }
    }
  ])
  const second = itemSources(db, { ...request, cursor: first.nextCursor })
  expect(second.nextCursor).toBeUndefined()
  expect(second.sources).toMatchObject([
    {
      owner: { type: 'npc-spawn', id: '9' },
      price: { extendedCostId: 0, moneyCopper: 300 },
      location: { spawnCount: 1, spawns: [{ spawnId: '9', map: { id: 3 } }] }
    }
  ])
})

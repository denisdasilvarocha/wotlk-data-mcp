import { connectCatalog } from './verify-catalog.mjs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const item = { type: 'item', id: '49623' }
const name = { query: 'Shadowmourne', types: ['item'] }
const recipe = { type: 'item', id: '728' }
const npc = { type: 'npc', id: '340' }

function shadowmourne({ records }) {
  return records.some((r) => r.id === item.id && r.name === name.query && r.type === item.type)
}

function compact({ record, source }) {
  return (
    record.id === item.id &&
    record.name === name.query &&
    record.summary.itemLevel === 284 &&
    record.source === 'tdb:item_template' &&
    record.locator === 'item_template[entry=49623]' &&
    !('detail' in record) &&
    !('gameplay' in record) &&
    source === undefined
  )
}

function location({ spawns }) {
  return spawns.some(
    ({ spawnId, source, locator, map, estimatedZoneMap: zone, zoneMapStatus }) =>
      spawnId === '79754' &&
      source === 'tdb:creature' &&
      locator === 'creature[guid=79754]' &&
      map.id === 0 &&
      zoneMapStatus === 'estimated-zone' &&
      zone?.zoneId === 1519 &&
      zone.zoneName === 'Stormwind City' &&
      Math.abs(zone.xPercent - 77.5) < 0.1 &&
      Math.abs(zone.yPercent - 52.7) < 0.1 &&
      zone.source === 'dbc:WorldMapArea.dbc' &&
      !!zone.locator
  )
}

function vendor(row) {
  return (
    row.method === 'vendor' &&
    row.owner?.type === 'npc' &&
    row.owner.id === npc.id &&
    row.owner.name === 'Kendor Kabonka' &&
    row.relation === 'sells' &&
    row.ownerEvidence.source === 'tdb:npc_vendor' &&
    row.ownerEvidence.locator === 'npc_vendor[entry=340,item=728,ExtendedCost=0]' &&
    location(row.location)
  )
}

function quest(row) {
  return (
    row.method === 'quest' &&
    row.owner?.type === 'quest' &&
    row.owner.id === '38' &&
    row.owner.name === 'Westfall Stew' &&
    row.relation === 'guaranteed-reward' &&
    row.ownerEvidence.source === 'tdb:quest_template' &&
    row.ownerEvidence.locator === 'quest_template[ID=38]'
  )
}

function counts({ domains, domainCounts, sources }) {
  return domains.length === 0 && domainCounts.loaded > 0 && domainCounts.missing > 0 && !sources
}

const craftedPlate = {
  types: ['item'],
  filters: {
    quality: 4,
    armorSubclass: 4,
    inventoryType: 7,
    minRequiredLevel: 80,
    maxRequiredLevel: 80,
    minItemLevel: 264,
    maxItemLevel: 264,
    acquisitionMethod: 'craft'
  }
}
const blades = [
  ['50798', '202239', '151165', 1, 0, '485', 161, 28046, 34240],
  ['51905', '202238', '151167', 4, 2, '487', 163, 28058, 34264]
]

const probes = [
  ['craftedPlateLegs', 'search', craftedPlate, checkCraftedPlate],
  ['bronzeShoppingList', 'get_crafting_materials', { id: '2841', quantity: 15 }, checkBronze],
  ['hoodTradeIn', 'get_item_sources', { id: '51158', method: 'vendor' }, checkVendorPrice],
  ...blades.map((blade) => [
    `bladeLoot${blade[0]}`,
    'get_item_sources',
    { id: blade[0], method: 'loot' },
    (p) => checkBlade(p, blade)
  ]),
  ['exact', 'search', { ...name, match: 'exact' }, shadowmourne],
  ['contains', 'search', name, shadowmourne],
  ['untyped', 'search', { query: name.query }, shadowmourne],
  ['prefix', 'search', { ...name, query: 'Shadowmourn', match: 'prefix' }, shadowmourne],
  [
    'typo',
    'search',
    { ...name, query: 'Shadowmorne', match: 'exact' },
    (p) => !p.records.length && shadowmourne(p.suggestions)
  ],
  ['miss', 'search', { ...name, query: 'not-an-item-12340' }, (p) => !p.records.length],
  [
    'rank',
    'search',
    { query: 'Fireball', types: ['spell'], match: 'exact', filters: { spellRank: 1 } },
    (p) =>
      p.records.some((r) => r.id === '133') &&
      p.records.every((r) => r.name === 'Fireball' && r.summary.NameSubtext_lang === 'Rank 1')
  ],
  [
    'hands',
    'search',
    { query: 'Warglaive of Azzinoth', types: ['item'], match: 'exact' },
    (p) =>
      p.records
        .map((r) => r.id)
        .toSorted()
        .join(',') === '32837,32838'
  ],
  ['compact', 'get_record', { ...item, view: 'compact' }, compact],
  [
    'full',
    'get_record',
    { ...item, view: 'full' },
    (p) => p.record.name === name.query && !!p.record.detail && !!p.source.revision
  ],
  ['location', 'get_record', { ...npc, view: 'full' }, (p) => location(p.record.gameplay)],
  [
    'graph',
    'get_relationships',
    { ...recipe, view: 'summary' },
    (p) =>
      p.relationshipStatus === 'known' &&
      p.groups.some(
        (g) =>
          g.direction === 'incoming' &&
          g.relation === 'sells' &&
          g.relatedType === 'npc' &&
          g.count === 1
      )
  ],
  [
    'seller',
    'get_relationships',
    { ...recipe, relation: 'sells', direction: 'incoming' },
    (p) =>
      p.links.some(
        (l) =>
          l.fromId === npc.id &&
          l.toId === recipe.id &&
          l.record.name === 'Kendor Kabonka' &&
          l.direction === 'incoming' &&
          l.source === 'tdb:npc_vendor'
      )
  ],
  [
    'reagent',
    'get_relationships',
    { type: 'spell', id: '2330', direction: 'outgoing', relation: 'reagent' },
    (p) =>
      p.links.every((l) => l.direction === 'outgoing' && l.detail.count === 1) &&
      p.links
        .map((l) => `${l.toId}/${l.record.name}`)
        .toSorted()
        .join(',') === '2447/Peacebloom,3371/Empty Vial,765/Silverleaf'
  ],
  [
    'unknown',
    'get_relationships',
    { type: 'title', id: '1', relation: 'title-reward', direction: 'incoming' },
    (p) => p.recordAvailable && !p.links.length && p.relationshipStatus === 'unknown'
  ],
  [
    'boss',
    'get_item_sources',
    { id: '50730' },
    (p) =>
      p.status === 'known' &&
      p.sources.some((r) => r.method === 'loot' && r.owner?.id === '39168' && r.path.length >= 2)
  ],
  [
    'noLoot',
    'get_item_sources',
    { id: recipe.id, method: 'loot' },
    (p) => p.item.id === recipe.id && !p.sources.length && p.status === 'unknown'
  ],
  [
    'trainer',
    'get_trainer_spells',
    { id: '5513', query: 'Smelt Silver' },
    (p) =>
      p.status === 'known' &&
      p.spells.some(
        (r) =>
          r.spell.id === '2658' && r.spell.name === 'Smelt Silver' && r.lesson.trainerId === '80'
      )
  ],
  ['domainCounts', 'get_coverage', { coverage: 'compact' }, counts],
  [
    'domainList',
    'get_coverage',
    { coverage: 'full' },
    (p) => p.domains.some((d) => d.type === 'item' && d.status === 'loaded')
  ],
  [
    'typeTypo',
    'get_coverage',
    { types: ['itme'], coverage: 'compact' },
    (p) => p.suggestions.types.itme.includes('item')
  ],
  ['badId', 'get_record', { type: 'item', id: '0' }, (p) => p.record === null],
  ['badCursor', 'search', { ...name, cursor: '!' }, null],
  ['badFilter', 'search', { ...name, filters: { inventedFilter: 1 } }, null],
  ['defaultRecord', 'get_record', item, compact],
  ['defaultCoverage', 'get_coverage', {}, counts],
  [
    'recipe',
    'get_item_sources',
    { id: recipe.id, method: 'all' },
    (p) =>
      p.item.name === 'Recipe: Westfall Stew' &&
      p.status === 'known' &&
      p.sources.some(vendor) &&
      p.sources.some(quest)
  ],
  [
    'vendorOnly',
    'get_item_sources',
    { id: recipe.id, method: 'vendor' },
    (p) => p.status === 'known' && p.sources.length === 1 && vendor(p.sources[0])
  ],
  [
    'questOnly',
    'get_item_sources',
    { id: recipe.id, method: 'quest' },
    (p) => p.status === 'known' && p.sources.length === 1 && quest(p.sources[0])
  ],
  [
    'craft',
    'get_item_sources',
    { id: '118', method: 'craft' },
    (p) =>
      p.status === 'known' &&
      p.sources.some(
        (s) =>
          s.method === 'craft' &&
          s.owner?.id === '2330' &&
          s.owner.name === 'Minor Healing Potion' &&
          s.relation === 'creates-item'
      )
  ],
  [
    'missingItem',
    'get_item_sources',
    { id: '0', method: 'all' },
    (p) =>
      p.item.id === '0' &&
      p.item.evidence === null &&
      !p.sources.length &&
      p.status === 'missing-entity'
  ],
  [
    'missingTrainer',
    'get_trainer_spells',
    { id: '0' },
    (p) =>
      p.npc.id === '0' &&
      p.npc.evidence === null &&
      !p.spells.length &&
      p.status === 'missing-entity'
  ],
  [
    'unknownTrainer',
    'get_trainer_spells',
    { id: npc.id },
    (p) => p.npc.id === npc.id && !p.spells.length && p.status === 'unknown'
  ],
  [
    'trainerFilterMiss',
    'get_trainer_spells',
    { id: '5513', query: 'not-a-lesson-12340' },
    (p) => !p.spells.length && p.status === 'unknown'
  ],
  [
    'unavailable',
    'get_relationships',
    { type: 'quest', id: '11345', direction: 'outgoing', relation: 'guaranteed-reward' },
    (p) =>
      p.relationshipStatus === 'known' &&
      p.links.some(
        (l) =>
          l.toId === '33776' &&
          l.toType === 'item' &&
          l.direction === 'outgoing' &&
          l.targetAvailable === false &&
          l.record === null
      )
  ],
  ...['starts', 'ends'].map((relation) => [
    relation,
    'get_relationships',
    { type: 'quest', id: '38', relation, direction: 'incoming' },
    (p) =>
      p.links.some(
        (l) => l.direction === 'incoming' && l.fromId === '235' && l.record.name === 'Salma Saldean'
      )
  ])
]

async function discover(client) {
  const { tools } = await client.listTools()
  const schema = Object.fromEntries(tools.map((t) => [t.name, t.inputSchema.properties]))
  assert.deepEqual(Object.keys(schema).toSorted(), [
    'get_coverage',
    'get_crafting_materials',
    'get_item_sources',
    'get_record',
    'get_relationships',
    'get_trainer_spells',
    'search'
  ])
  assert.deepEqual(schema.search.match.enum.toSorted(), ['contains', 'exact', 'prefix'])
  assert.equal(schema.search.filters.properties.spellRank.type, 'integer')
  assert.equal(schema.search.filters.properties.inventoryType.type, 'integer')
  assert.deepEqual(schema.search.filters.properties.acquisitionMethod.enum.toSorted(), [
    'craft',
    'loot',
    'quest',
    'vendor'
  ])
  assert.equal(schema.get_crafting_materials.id.type, 'string')
  assert.equal(schema.get_crafting_materials.quantity.type, 'integer')
  assert.deepEqual(schema.get_record.view.enum.toSorted(), ['compact', 'full'])
  assert.deepEqual(schema.get_relationships.view.enum.toSorted(), ['detail', 'summary'])
  assert.deepEqual(schema.get_relationships.direction.enum.toSorted(), [
    'both',
    'incoming',
    'outgoing'
  ])
  assert.deepEqual(schema.get_coverage.coverage.enum.toSorted(), ['compact', 'full'])
  assert.equal(schema.get_coverage.includeSources.type, 'boolean')
  assert.deepEqual(schema.get_item_sources.method.enum.toSorted(), [
    'all',
    'craft',
    'loot',
    'quest',
    'vendor'
  ])
  for (const tool of [
    'search',
    'get_coverage',
    'get_relationships',
    'get_item_sources',
    'get_trainer_spells'
  ]) {
    assert.equal(schema[tool].limit.type, 'integer', tool)
    assert.equal(schema[tool].cursor.type, 'string', tool)
  }
}

async function readPage(client, tool, args) {
  const result = await client.callTool({ name: tool, arguments: args })
  if (result.isError) {
    assert.fail(`${tool}: ${JSON.stringify(result.content)}`)
  }
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
  return result.structuredContent
}

async function checkPages(client, tool, args, field) {
  const expected = await readPage(client, tool, { ...args, limit: 2 })
  const first = await readPage(client, tool, { ...args, limit: 1 })
  assert.equal(first[field].length, 1, tool)
  assert.equal(typeof first.nextCursor, 'string', tool)
  const second = await readPage(client, tool, { ...args, limit: 1, cursor: first.nextCursor })
  assert.equal(second[field].length, 1, tool)
  assert.notDeepEqual(first[field][0], second[field][0], tool)
  assert.deepEqual([...first[field], ...second[field]], expected[field], tool)
  return expected[field]
}

function checkCraftedPlate({ records, nextCursor }) {
  assert(!nextCursor)
  const expected = [
    ['49902', 'Puresteel Legplates', '70562', 47494],
    ['49903', 'Legplates of Painful Death', '70565', 47497],
    ['49904', 'Pillars of Might', '70567', 47499]
  ]
  assert.deepEqual(
    records.map((r) => r.id).toSorted(),
    expected.map(([id]) => id)
  )
  for (const [id, itemName, spellId, row] of expected) {
    const r = records.find((record) => record.id === id)
    assert.equal(r.name, itemName)
    assert.equal(r.source, 'tdb:item_template')
    assert.equal(r.locator, `item_template[entry=${id}]`)
    assert.deepEqual(
      r.craftingSpells.map((s) => [s.id, s.name, s.source, s.locator]),
      [[spellId, itemName, 'dbc:Spell.dbc', `DBFilesClient/Spell.dbc#row=${row}`]]
    )
  }
  return true
}

function checkBronze(plan) {
  assert.equal(plan.status, 'complete')
  assert.equal(plan.quantity, 15)
  assert.deepEqual(
    plan.shoppingList
      .map((entry) => [entry.item.id, entry.quantity])
      .toSorted(([a], [b]) => a.localeCompare(b)),
    [
      ['2770', 8],
      ['2771', 8]
    ]
  )
  assert.deepEqual(
    plan.crafts
      .map((step) => [
        step.spell.id,
        step.item.id,
        step.yieldPerCraft,
        step.casts,
        step.producedQuantity,
        step.spell.locator
      ])
      .toSorted(([a], [b]) => a.localeCompare(b)),
    [
      ['2657', '2840', 1, 8, 8, 'DBFilesClient/Spell.dbc#row=683'],
      ['2659', '2841', 2, 8, 16, 'DBFilesClient/Spell.dbc#row=685'],
      ['3304', '3576', 1, 8, 8, 'DBFilesClient/Spell.dbc#row=900']
    ]
  )
  return true
}

async function checkMaterialGaps(client) {
  const tool = 'get_crafting_materials'
  const alternate = await readPage(client, tool, { id: '36860' })
  assert.equal(alternate.status, 'incomplete')
  const choice = alternate.issues.find(
    (i) => i.itemId === '36860' && i.code === 'alternate-recipes'
  )
  // 49244 is an on-use item conversion, not a profession recipe.
  assert.deepEqual(choice?.spells.map((s) => s.id).toSorted(), ['53773', '53784'])
  assert.deepEqual(alternate.shoppingList, [])
  await Promise.all(
    [
      ['2770', 'unknown'],
      ['0', 'missing-entity']
    ].map(async ([id, status]) => {
      const p = await readPage(client, tool, { id })
      assert.equal(p.item.id, id)
      assert.equal(p.status, status)
      assert.deepEqual(p.shoppingList, [])
      assert.deepEqual(p.crafts, [])
    })
  )
}

function checkBlade(p, [id, object, spawn, mask, mode, dbcId, row, lootTable, pool]) {
  assert.equal(p.status, 'known')
  assert.equal(p.item.name, "Ramaladni's Blade of Culling")
  assert.deepEqual(
    p.sources.map((s) => [s.owner.type, s.owner.id, s.owner.name]),
    [['game-object', object, "Deathbringer's Cache"]]
  )
  const [s] = p.sources
  assert.deepEqual(
    s.path.map((entry) => entry.locator),
    [
      `gameobject_loot_template[Entry=${lootTable},Item=1]`,
      `reference_loot_template[Entry=${pool},Item=${id}]`
    ]
  )
  assert.equal(s.objectSpawns.status, 'known')
  assert.deepEqual(
    s.objectSpawns.spawns.map((r) => [r.id, r.mapId, r.spawnMask, r.locator]),
    [[spawn, '631', mask, `gameobject[guid=${spawn}]`]]
  )
  const [{ modes }] = s.objectSpawns.spawns
  assert.deepEqual(
    modes.map((m) => m.difficulty),
    [mode]
  )
  assert.deepEqual(
    modes[0].records.map((r) => [r.id, r.maxPlayers, r.source, r.locator]),
    [[dbcId, 10, 'dbc:MapDifficulty.dbc', `DBFilesClient/MapDifficulty.dbc#row=${row}`]]
  )
  return true
}

async function checkTransportChest(client) {
  // The Gunship Armory spawns on transport maps, not on map 631.
  const transport = await readPage(client, 'get_item_sources', { id: '50345', method: 'loot' })
  const spawns = transport.sources.flatMap((s) => s.objectSpawns.spawns)
  assert.deepEqual(spawns.map((s) => s.mapId).toSorted(), ['672', '673'])
  for (const s of spawns) {
    assert.equal(s.spawnMask, 4)
    assert.deepEqual(s.modes, [{ difficulty: 2, records: [] }])
  }
}

function checkVendorPrice(p) {
  assert.equal(p.item.name, 'Sanctified Bloodmage Hood')
  const seller = p.sources.find((s) => s.owner.id === '35496')
  assert.equal(seller?.owner.name, 'Rueben Lauren')
  assert.equal(seller.ownerEvidence.locator, 'npc_vendor[entry=35496,item=51158,ExtendedCost=2748]')
  const { moneyCopper, extendedCostId, extendedCost } = seller.price
  assert.deepEqual([moneyCopper, extendedCostId, extendedCost.id], [0, 2748, '2748'])
  assert.equal(extendedCost.source, 'dbc:ItemExtendedCost.dbc')
  assert.equal(extendedCost.locator, 'DBFilesClient/ItemExtendedCost.dbc#row=732')
  assert.deepEqual([extendedCost.honorPoints, extendedCost.arenaPoints], [0, 0])
  assert.deepEqual(
    extendedCost.items
      .map((i) => [i.id, i.name, i.count, i.evidence.locator])
      .toSorted(([a], [b]) => a.localeCompare(b)),
    [
      ['50276', 'Bloodmage Hood', 1, 'item_template[entry=50276]'],
      ['52025', "Vanquisher's Mark of Sanctification", 1, 'item_template[entry=52025]']
    ]
  )
  return true
}

export async function evaluateCatalog(client, rounds = 1, warmups = 0) {
  await discover(client)
  await checkPages(client, 'search', craftedPlate, 'records')
  await checkMaterialGaps(client)
  await checkTransportChest(client)
  await Promise.all(
    [
      ['get_record', item, { view: 'compact' }],
      ['get_coverage', {}, { coverage: 'compact' }],
      ['get_item_sources', { id: recipe.id }, { method: 'loot' }]
    ].map(async ([tool, args, defaults]) => {
      const [implicit, explicit] = await Promise.all([
        readPage(client, tool, args),
        readPage(client, tool, { ...args, ...defaults })
      ])
      assert.deepEqual(implicit, explicit, tool)
    })
  )
  await checkPages(client, 'get_coverage', { includeSources: true }, 'sources')
  const stock = await checkPages(
    client,
    'get_relationships',
    { ...npc, direction: 'outgoing', relation: 'sells' },
    'links'
  )
  assert(
    stock.every(
      (l) =>
        l.direction === 'outgoing' &&
        l.fromId === npc.id &&
        l.record.type === 'item' &&
        l.record.id === l.toId &&
        !!l.record.name
    )
  )
  const { records } = await readPage(client, 'search', {
    query: 'Recipe: Westfall Stew',
    types: ['item'],
    match: 'exact'
  })
  assert.deepEqual(
    records.map(({ id }) => id),
    [recipe.id]
  )
  const [{ id }] = records
  const sources = await checkPages(client, 'get_item_sources', { id, method: 'all' }, 'sources')
  assert(sources.some(vendor) && sources.some(quest))
  const loot = await readPage(client, 'get_item_sources', { id, method: 'loot' })
  assert.equal(loot.status, 'unknown')
  assert.deepEqual(loot.sources, [])
  const measurements = {}
  const requests = Array.from({ length: rounds + warmups }, (_, round) =>
    Array.from(probes.keys(), (j) => ({ probe: probes[(j + round) % probes.length], round }))
  ).flat()
  await requests.reduce(async (previous, { probe, round }) => {
    await previous
    const [label, tool, args, passes] = probe
    const start = performance.now()
    const result = await client.callTool({ name: tool, arguments: args })
    const ms = performance.now() - start
    if (passes === null) {
      assert.equal(result.isError, true, label)
    } else {
      if (result.isError) {
        assert.fail(JSON.stringify({ label, content: result.content }))
      }
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent, label)
      assert(passes(result.structuredContent), label)
    }
    if (round >= warmups) {
      const sample = (measurements[label] ??= {
        responseBytes: Buffer.byteLength(JSON.stringify(result)),
        ms: []
      })
      sample.ms.push(ms)
    }
  }, Promise.resolve())
  return { rounds, warmups, measurements }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { client, connect } = connectCatalog(process.argv[2])
  try {
    await connect()
    console.log(JSON.stringify(await evaluateCatalog(client, 10, 2), null, 2))
  } finally {
    await client.close()
  }
}

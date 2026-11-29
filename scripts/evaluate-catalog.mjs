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

const probes = [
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
    'get_item_sources',
    'get_record',
    'get_relationships',
    'get_trainer_spells',
    'search'
  ])
  assert.deepEqual(schema.search.match.enum.toSorted(), ['contains', 'exact', 'prefix'])
  assert.equal(schema.search.filters.properties.spellRank.type, 'integer')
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
  assert(!result.isError, `${tool}: ${JSON.stringify(result.content)}`)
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

export async function evaluateCatalog(client, rounds = 1, warmups = 0) {
  await discover(client)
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
      assert(!result.isError, JSON.stringify({ label, content: result.content }))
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

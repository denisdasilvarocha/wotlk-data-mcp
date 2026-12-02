import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const itemLookup = { type: 'item', id: '49623' }
const filteredSearch = {
  types: ['item'],
  filters: { quality: 4, armorSubclass: 4, minRequiredLevel: 78, maxRequiredLevel: 80 },
  limit: 20
}

function connectCatalog(cli) {
  const client = new Client(
    { name: 'wotlk-catalog-check', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  )
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli ?? fileURLToPath(new URL('../dist/index.mjs', import.meta.url))],
    env: process.env.WOTLK_DATA_DB ? { WOTLK_DATA_DB: resolve(process.env.WOTLK_DATA_DB) } : {}
  })
  return { client, connect: () => client.connect(transport) }
}

export async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args })
  if (result.isError) {
    assert.fail(`${name} ${JSON.stringify(args)}: ${JSON.stringify(result.content)}`)
  }
  assert(result.structuredContent, `${name} must return structuredContent`)
  return result
}

function inOrder(items, operation) {
  return items.reduce((previous, item) => previous.then(() => operation(item)), Promise.resolve())
}

export function assertItemLookup({ record }) {
  assert.equal(record?.type, itemLookup.type)
  assert.equal(record?.id, itemLookup.id)
  assert.equal(record?.name, 'Shadowmourne')
  assert.equal(record.summary.itemLevel, 284)
  assert.equal(record.summary.requiredLevel, 80)
}

function assertFilteredSearch({ records, nextCursor }) {
  assert.equal(records.length, filteredSearch.limit)
  assert.equal(typeof nextCursor, 'string')
  for (const { type, summary } of records) {
    assert.equal(type, 'item')
    assert.equal(summary.quality, 4)
    assert.equal(summary.armorSubclass, 4)
    assert(summary.requiredLevel >= 78 && summary.requiredLevel <= 80)
  }
}

function assertSourceInventory(sources) {
  const clientTables = sources.filter(
    ({ id, status }) => id.startsWith('dbc:') && id.endsWith('.dbc') && status !== 'missing'
  )
  const worldTables = sources.filter(({ id }) => id.startsWith('tdb:'))
  assert.equal(clientTables.length, 245, 'English client DBC inventory')
  assert.equal(worldTables.length, 186, 'Pinned TrinityCore tables and views')
  assert.equal(
    worldTables.reduce((sum, source) => sum + source.rows, 0),
    3_093_738
  )
  for (const { id, status, rows, reason, purpose, build, sha256 } of [
    ...clientTables,
    ...worldTables
  ]) {
    assert.equal(build, 12340, id)
    assert.match(sha256, /^[\da-f]{64}$/u, id)
    assert(purpose, id)
    assert(Number.isSafeInteger(rows) && rows >= 0, id)
    assert(status === 'loaded' || (status === 'skipped' && reason), id)
  }
  for (const [id, rows] of [
    ['milkyway-lua-functions', 2_137],
    ['milkyway-lua-events', 558],
    ['milkyway-lua-widgets', 38]
  ]) {
    const source = sources.find((entry) => entry.id === id)
    assert.equal(source?.status, 'loaded', id)
    assert.equal(source.rows, rows, id)
    assert.equal(source.revision, '7d240972523b4a326409d26b86d30c9bd6cd0a7b', id)
  }
}

const namedRecords = [
  ['item', '49623', 'Shadowmourne', 'tdb:item_template'],
  ['npc', '340', 'Kendor Kabonka', 'tdb:creature_template'],
  ['quest', '11972', 'Shards of Ahune', 'tdb:quest_template'],
  ['game-object', '1618', 'Peacebloom', 'tdb:gameobject_template'],
  ['item-set', '901', 'Lightsworn Plate', 'dbc:ItemSet.dbc'],
  ['spell', '133', 'Fireball', 'dbc:Spell.dbc'],
  ['achievement', '870', '100000 Honorable Kills', 'dbc:Achievement.dbc'],
  ['title', '126', '%s of the Alliance', 'dbc:CharTitles.dbc'],
  ['class', '8', 'Mage', 'dbc:ChrClasses.dbc'],
  ['race', '1', 'Human', 'dbc:ChrRaces.dbc'],
  ['skill-line', '171', 'Alchemy', 'dbc:SkillLine.dbc'],
  ['map', '631', 'Icecrown Citadel', 'dbc:Map.dbc'],
  ['taxi-node', '2', 'Stormwind, Elwynn', 'dbc:TaxiNodes.dbc'],
  ['dungeon-encounter', '845', 'Lord Marrowgar', 'dbc:DungeonEncounter.dbc'],
  ['lfg-dungeon', '202', 'Utgarde Keep', 'dbc:LFGDungeons.dbc'],
  ['battleground', '2', 'Warsong Gulch', 'dbc:BattlemasterList.dbc'],
  ['faction', '72', 'Stormwind', 'dbc:Faction.dbc'],
  ['world-event', '1', 'Midsummer Fire Festival', 'tdb:game_event'],
  ['creature-family', '1', 'Wolf', 'dbc:CreatureFamily.dbc'],
  ['mount', '24242', 'Swift Razzashi Raptor', 'dbc:Spell.dbc'],
  ['companion', '4055', 'Mechanical Squirrel', 'dbc:Spell.dbc'],
  ['pet', '688', 'Summon Imp', 'dbc:Spell.dbc']
]

async function verifyCatalog(cli) {
  assert(process.env.WOTLK_DATA_DB, 'Set WOTLK_DATA_DB to a locally imported catalog')
  const { client, connect } = connectCatalog(cli)
  try {
    await connect()
    const { tools } = await client.listTools()
    for (const name of [
      'search',
      'get_record',
      'get_relationships',
      'get_coverage',
      'get_item_sources',
      'get_crafting_materials',
      'get_trainer_spells'
    ]) {
      assert(
        tools.some((tool) => tool.name === name),
        `Tool missing: ${name}`
      )
    }
    async function lookup(name, args) {
      return (await callTool(client, name, args)).structuredContent
    }
    async function get(type, id) {
      const { record } = await lookup('get_record', { type, id, view: 'full' })
      assert.equal(record?.type, type, `${type}:${id}`)
      assert.equal(record?.id, id, `${type}:${id}`)
      assert(record?.locator, `${type}:${id} source locator`)
      return record
    }
    async function links(type, id, relation, options = {}) {
      return lookup('get_relationships', { type, id, relation, ...options })
    }
    async function link(type, id, relation, targetType, targetId, options = {}) {
      const page = await links(type, id, relation, { limit: 100, ...options })
      const found = page.links.find(
        (entry) => entry.record?.type === targetType && entry.record.id === targetId
      )
      assert(found?.targetAvailable, `${type}:${id} ${relation} ${targetType}:${targetId}`)
      return found
    }

    const checks = {
      async inventory() {
        const compact = await lookup('get_coverage', {})
        assert(!compact.sources, 'Source inventory is opt-in')
        assert(compact.domainCounts.loaded > 0)
        assert.deepEqual(compact.domains, [])
        const { domains } = await lookup('get_coverage', { coverage: 'full' })
        const sources = []
        const cursors = new Set()
        async function inventoryPage(cursor) {
          const page = await lookup('get_coverage', { includeSources: true, limit: 40, cursor })
          assert(page.sources.length > 0 && page.sources.length <= 40)
          sources.push(...page.sources)
          if (page.nextCursor !== undefined) {
            assert.equal(typeof page.nextCursor, 'string')
            assert(!cursors.has(page.nextCursor), 'Repeated inventory cursor')
            cursors.add(page.nextCursor)
            await inventoryPage(page.nextCursor)
          }
        }
        await inventoryPage()
        assert(cursors.size > 0, 'Source inventory must span multiple pages')
        const ids = sources.map(({ id }) => id)
        assert.equal(new Set(ids).size, ids.length, 'Duplicate source ID')
        const db = new DatabaseSync(process.env.WOTLK_DATA_DB, { readOnly: true })
        try {
          const expected = db.prepare('SELECT id FROM sources ORDER BY id').all()
          assert.deepEqual(
            ids,
            expected.map(({ id }) => id)
          )
        } finally {
          db.close()
        }
        assertSourceInventory(sources)
        for (const [type] of namedRecords) {
          assert(
            domains.some((domain) => domain.type === type && domain.status !== 'missing'),
            type
          )
        }
      },
      async records() {
        await inOrder(namedRecords, async ([type, id, name, source]) => {
          const record = await get(type, id)
          assert.equal(record.name, name, `${type}:${id} name`)
          assert.equal(record.source, source, `${type}:${id} source`)
          const page = await lookup('search', { types: [type], query: name, limit: 100 })
          assert(
            page.records.some((match) => match.id === id),
            `${type}:${id} by name`
          )
        })
        const { records } = await lookup('search', { types: ['spell'], query: 'Fireball' })
        assert(
          records.filter(({ name }) => name === 'Fireball').length > 1,
          'Distinguish duplicate spell names'
        )
      },
      async loadedTypes() {
        const { domains } = await lookup('get_coverage', { coverage: 'full' })
        const queryable = domains.filter(({ status }) => status !== 'missing')
        const db = new DatabaseSync(process.env.WOTLK_DATA_DB, { readOnly: true })
        try {
          const hasRecords = db.prepare('SELECT 1 FROM records WHERE type = ? LIMIT 1')
          await inOrder(queryable, async ({ type }) => {
            const {
              records: [first]
            } = await lookup('search', { types: [type], limit: 1 })
            assert.equal(
              !!first,
              !!hasRecords.get(type),
              `${type} search must match catalog population`
            )
            if (!first) {
              return
            }
            const record = await get(type, first.id)
            assert.equal(record.name, first.name)
            const query = first.name.slice(0, 256)
            const { records } = await lookup('search', { types: [type], query, limit: 100 })
            assert(
              records.some(({ id }) => id === first.id),
              `${type}:${first.id} by name`
            )
          })
        } finally {
          db.close()
        }
      },
      async pagination() {
        assertItemLookup(await lookup('get_record', itemLookup))
        const first = await lookup('search', filteredSearch)
        assertFilteredSearch(first)
        assert.deepEqual(await lookup('search', filteredSearch), first)
        const second = await lookup('search', { ...filteredSearch, cursor: first.nextCursor })
        assertFilteredSearch(second)
        assert.equal(new Set([...first.records, ...second.records].map(({ id }) => id)).size, 40)
        const empty = await lookup('search', { types: ['item'], query: 'impossible-search-12340' })
        assert.deepEqual(empty.records, [])
        const invalid = [
          { ...filteredSearch, cursor: '!' },
          { ...filteredSearch, filters: { inventedFilter: 4 } }
        ]
        await Promise.all(
          invalid.map(async (args) => {
            const response = await client.callTool({ name: 'search', arguments: args })
            assert(response.isError, `Accepted invalid search ${JSON.stringify(args)}`)
          })
        )
      },
      async lua() {
        const item = await get('lua-function', 'GetItemInfo')
        assert.deepEqual(item.detail.argumentAlternatives, [['itemID'], ['itemName'], ['itemLink']])
        assert.deepEqual(
          item.detail.returns.map(({ name }) => name),
          [
            'name',
            'link',
            'quality',
            'iLevel',
            'reqLevel',
            'class',
            'subclass',
            'maxStack',
            'equipSlot',
            'texture',
            'vendorPrice'
          ]
        )
        assert(
          item.detail.evidence.some(
            ({ source, returnPositions }) =>
              source === 'framexml-container-frame' && returnPositions?.join(',') === '1,3'
          )
        )
        const event = await get('lua-event', 'UNIT_HEALTH')
        assert.equal(event.detail.payload[0].name, 'unitTarget')
        assert.equal(event.detail.payload[0].type, 'string')
        const method = await get('lua-method', 'StatusBar:SetMinMaxValues')
        assert.equal(method.summary.widget, 'StatusBar')
        assert.equal(method.summary.inherited, false)
        assert.deepEqual(
          method.detail.parameters.map(({ name, type }) => [name, type]),
          [
            ['minValue', 'number'],
            ['maxValue', 'number']
          ]
        )
        const partial = await get('lua-function', 'AbandonQuest')
        assert.equal(partial.detail.documentation.returns, 'unknown')
        const inherited = await get('lua-method', 'StatusBar:GetName')
        assert.equal(inherited.summary.inherited, true)
        const { records } = await lookup('search', {
          types: ['lua-method'],
          query: 'StatusBar:SetMinMaxValues'
        })
        assert(records.some(({ id }) => id === method.id))
      },
      async offsets() {
        const field = await get('offset', 'WoWOffsets::Object::CGContainer_C::this+0x760')
        assert.equal(field.summary.kind, 'field-offset')
        assert.equal(field.summary.value, '0x760')
        assert(field.detail.uncertainty)
        assert.equal(field.source, 'offsets:objects.md')
        const address = await get('offset', 'WoWOffsets::Cache::ClientDb::GetRow')
        assert.equal(address.summary.value, '0x0065C290')
        assert.equal(address.detail.addressConvention, 'preferred-image VA')
        const { records } = await lookup('search', {
          types: ['offset'],
          query: 'GetRow',
          filters: { subsystem: 'client-db' }
        })
        assert.equal(
          new Set(records.filter(({ name }) => name === 'GetRow').map(({ id }) => id)).size,
          2
        )
        const id = 'WoWOffsets::ObjectManager::ClntObjMgr::GetObjectPtr'
        const { coverage, record } = await lookup('get_record', {
          type: 'offset',
          id,
          coverage: 'full'
        })
        assert.equal(record?.id, id)
        assert.equal(record?.source, 'offsets:objects.md')
        assert.deepEqual(coverage.domains, [{ type: 'offset', status: 'loaded' }])
        const castSpell = await lookup('search', {
          types: ['offset'],
          query: 'CastSpell',
          match: 'exact',
          filters: { subsystem: 'spells' }
        })
        assert.equal(castSpell.records.length, 2)
      },
      async gearAndQuests() {
        await link('item-set', '901', 'member-item', 'item', '51731')
        await link('quest', '11972', 'choice-reward', 'item', '35279')
        await link('quest', '11972', 'choice-reward', 'item', '35280')
        await link('quest', '55', 'guaranteed-reward', 'item', '7344')
        await link('quest', '55', 'choice-reward', 'item', '2954')
        const unavailable = await links('quest', '11345', 'guaranteed-reward')
        const reward = unavailable.links.find(
          ({ toId, toType }) => toType === 'item' && toId === '33776'
        )
        assert.equal(reward?.targetAvailable, false)
        assert.equal(reward.record, null)
      },
      async achievements() {
        const { links: titles } = await links('achievement', '870', 'title-reward')
        assert.deepEqual(titles.map(({ toId, detail }) => [toId, detail.faction]).toSorted(), [
          ['126', 'alliance'],
          ['127', 'horde']
        ])
        await link('achievement', '870', 'achievement-id', 'achievement-criteria', '6790', {
          direction: 'incoming'
        })
        await link('title', '126', 'title-reward', 'achievement', '870', { direction: 'incoming' })
        const title = await get('title', '1')
        const unlinked = await links('title', title.id, 'title-reward', { direction: 'incoming' })
        assert.equal(unlinked.relationshipStatus, 'unknown')
      },
      async spawnsAndServices() {
        const first = await links('game-object', '1618', 'spawn', { limit: 1 })
        assert.equal(first.links.length, 1)
        const [{ record: spawn }] = first.links
        assert.equal(spawn.type, 'game-object-spawn')
        assert.equal(spawn.summary.entry, 1618)
        for (const key of ['map', 'x', 'y', 'z', 'phaseMask', 'spawnMask']) {
          assert(Number.isFinite(spawn.summary[key]), key)
        }
        assert(first.nextCursor)
        const second = await links('game-object', '1618', 'spawn', {
          limit: 1,
          cursor: first.nextCursor
        })
        assert.notEqual(second.links[0].record.id, spawn.id)
        await link('game-object', '1618', 'loot', 'loot-table', 'gameobject_loot_template:1415')
        await link(
          'loot-table',
          'gameobject_loot_template:1415',
          'loot-entry',
          'loot-entry',
          'gameobject_loot_template:1415:2447'
        )
        await link('loot-entry', 'gameobject_loot_template:1415:2447', 'loot-item', 'item', '2447')
        const vendor = await link('item', '728', 'sells', 'npc', '340', { direction: 'incoming' })
        await link('npc', '340', 'stock', 'vendor-stock', vendor.detail.stockId)
        const placement = await link('npc', '340', 'spawn', 'npc-spawn', '79754')
        assert.equal(placement.record.summary.map, 0)
        await link('npc', '68', 'gossip', 'gossip-menu', '435')
        await link('npc', '1215', 'trainer', 'trainer', '67')
      },
      async professions() {
        await link('item', '118', 'creates-item', 'spell', '2330', { direction: 'incoming' })
        await link('spell', '2330', 'reagent', 'item', '2447')
        await link('spell', '2330', 'skill-line', 'skill-line', '171')
      },
      async travelAndDungeons() {
        await link('taxi-node', '2', 'continent-id', 'map', '0')
        await link('dungeon-encounter', '845', 'map-id', 'map', '631')
        await link('battleground', '2', 'map-id', 'map', '489')
      },
      async progression() {
        await link('character-start', '1:8', 'class', 'class', '8')
        await link('character-start', '1:8', 'race', 'race', '1')
        await link('talent', '124', 'tab-id', 'talent-tab', '161')
      },
      async eventsAndCollectibles() {
        await link('world-event', '1', 'holiday', 'holiday', '341')
        await link('mount', '24242', 'spell', 'spell', '24242')
        await link('companion', '4055', 'spell', 'spell', '4055')
        await link('companion', '4055', 'creature', 'npc', '2671')
        await link('pet', '688', 'spell', 'spell', '688')
        const unknown = await get('companion', '10681')
        assert.equal(unknown.detail.acquisition, 'unknown')
        assert(unknown.detail.classification.length > 0)
        await link('vehicle', '1', 'seat-id', 'vehicle-seat', '121')
      }
    }
    const failures = []
    await inOrder(Object.entries(checks), async ([name, check]) => {
      try {
        await check()
      } catch (error) {
        failures.push(`${name}: ${error.message}`)
      }
    })
    assert.equal(failures.length, 0, failures.join('\n'))
  } finally {
    await client.close()
  }
  console.log('Catalog acceptance checks passed')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await verifyCatalog(process.argv[2])
}

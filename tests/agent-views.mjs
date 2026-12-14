import { batch, checkInvalid, read } from '../scripts/catalog-client.mjs'
import assert from 'node:assert/strict'

export async function checkFixtureViews(client, fixture) {
  const { type, id, name } = fixture
  const [brief, results] = await batch(client, [
    { op: 'record', type, id },
    { op: 'search', types: [type], query: name, match: 'exact' }
  ])
  assert.equal(brief.record.id, id)
  assert.equal(results.records[0].id, id)
  const record = await read(client, 'record', { type, id })
  assert.deepEqual(record.record, fixture)
  const facts = await read(client, 'record', { type, id, view: 'facts' })
  assert.deepEqual(facts.record, fixture)
  const matches = await read(client, 'search', { types: [type], query: name, match: 'exact' })
  assert.deepEqual(matches.records, [{ type, id, name }])
  const coverage = await read(client, 'coverage', { types: [type] })
  assert.equal(coverage.status, 'loaded')
  const links = await read(client, 'links', { type, id, view: 'list' })
  assert.equal(links.relationshipStatus, 'unknown')
  const lessons = await read(client, 'lessons', { id, view: 'list' })
  assert.equal(lessons.status, 'missing-entity')
  const shopping = await read(client, 'materials', { id, view: 'shopping' })
  assert.equal(shopping.status, 'unknown')
  await checkOverview(client, id)
}

async function checkFacts(client) {
  const spell = { type: 'spell', id: '133' }
  const facts = await read(client, 'record', { ...spell, view: 'facts' })
  const full = await read(client, 'record', { ...spell, view: 'full' })
  assert.equal(facts.record.source, 'dbc:Spell.dbc')
  assert.equal(facts.record.locator, full.record.locator)
  assert.deepEqual(facts.record.gameplay, full.record.gameplay)
  assert.equal(facts.record.gameplay.duration.seconds, 4)
  assert(JSON.stringify(facts).length < JSON.stringify(full).length / 2)
  assert(!('detail' in facts.record || 'source' in facts))
  const lua = { type: 'lua-function', id: 'GetItemInfo', view: 'facts' }
  const { record } = await read(client, 'record', lua)
  assert.equal(record.source, 'milkyway-lua-functions')
  assert(record.locator)
  assert.match(record.api.signature, /GetItemInfo\(itemID\)/)
  assert.match(record.api.description, /cache/)
  assert(!('detail' in record))
}

async function checkList(client, tool, args, field) {
  const detail = await read(client, tool, { ...args, limit: 2 })
  const list = { ...args, view: 'list', limit: 1 }
  const first = await read(client, tool, list)
  assert(first.nextCursor)
  const second = await read(client, tool, { ...list, cursor: first.nextCursor })
  assert.equal(first[field].length, 1)
  const rows = [...first[field], ...second[field]]
  assert.equal(rows.length, 2)
  rows.forEach((row, i) => {
    const expected = detail[field][i]
    if (field === 'links') {
      assert.equal(row.id, expected.record.id)
      assert.equal(row.name, expected.record.name)
      assert.equal(row.source, expected.source)
      assert.equal(row.locator, expected.locator)
      assert(row.available && !('detail' in row))
    } else {
      assert.deepEqual(row.spell, expected.spell)
      assert.equal(row.rank, expected.rank)
      assert.equal(row.rankNumber, expected.rankNumber)
      assert.equal(row.lesson.locator, expected.lesson.locator)
      assert(!('requirements' in row.lesson))
    }
  })
}

async function checkShopping(client) {
  const tool = 'materials'
  const args = { id: '2841', quantity: 15 }
  const plan = await read(client, tool, args)
  const shopping = await read(client, tool, { ...args, view: 'shopping' })
  assert.equal(shopping.status, 'complete')
  assert.deepEqual(shopping.shoppingList, plan.shoppingList)
  assert.deepEqual(
    shopping.recipes,
    plan.crafts.map((step) => step.spell)
  )
  assert(!('crafts' in shopping))
  const blocked = await read(client, tool, { id: '36860', view: 'shopping' })
  assert.equal(blocked.status, 'incomplete')
  assert.deepEqual(blocked.shoppingList, [])
  assert.equal(blocked.issues[0].code, 'alternate-recipes')
}

async function checkOverview(client, id) {
  const tool = 'sources'
  const { item, methods } = await read(client, tool, { id, method: 'overview' })
  const names = ['craft', 'loot', 'quest', 'vendor']
  assert.deepEqual(methods.map((row) => row.method).toSorted(), names)
  assert.equal(
    methods.every((row) => row.status === 'missing-entity'),
    id === '0'
  )
  await Promise.all(
    methods.map(async ({ method, status, example, more, coverage }) => {
      const page = await read(client, tool, { id, method, limit: 1 })
      assert.deepEqual(item, page.item)
      assert.equal(status, page.status)
      assert.equal(more, Boolean(page.nextCursor))
      assert.equal(coverage.status, page.coverage.status)
      if (status === 'known') {
        const [source] = page.sources
        assert.deepEqual(example.owner, source.owner)
        assert.equal(example.relation, source.relation)
        assert.deepEqual(example.ownerEvidence, source.ownerEvidence)
        if (method === 'loot') {
          assert.equal(example.path[0].locator, source.path[0].locator)
        }
      } else {
        assert.equal(status, id === '0' ? 'missing-entity' : 'unknown')
        assert.equal(example, undefined)
      }
    })
  )
}

function expandRow({ common, columns }, values) {
  const row = { ...common }
  for (const [i, key] of columns.entries()) {
    if (values[i] !== null) {
      row[key] = values[i]
    }
  }
  if (!row.ownerType) {
    return row
  }
  const { ownerId, ownerName, ownerType, pathSource, pathLocator, questRequired, ...rest } = row
  const owner = {
    type: ownerType,
    id: ownerId,
    ...(ownerName !== undefined && { name: ownerName })
  }
  if (pathSource) {
    rest.path = [
      { source: pathSource, locator: pathLocator, ...(questRequired && { questRequired }) }
    ]
  }
  return { ...rest, owner }
}

async function checkCompact(client, request) {
  const [brief, compact] = await batch(client, [request, { ...request, view: 'compact' }])
  const { op } = request
  const table = compact[op]
  const rows = table.rows.map((row) => expandRow(table, row))
  assert.deepEqual({ ...compact, [op]: rows }, brief)
}

export async function checkAgentViews(client) {
  const [fireball, lua] = await batch(client, [
    {
      op: 'search',
      types: ['spell'],
      query: 'Fireball',
      match: 'exact',
      filters: { spellRank: 1 },
      fields: ['id', 'rank', 'effects']
    },
    { op: 'record', type: 'lua-function', id: 'GetSpellInfo', fields: ['signature'] }
  ])
  assert.deepEqual(fireball.records, [
    { id: '133', rank: 'Rank 1', effects: ['school damage', 'apply aura (periodic damage)'] }
  ])
  assert.match(lua.record.signature, /GetSpellInfo\(id\)/)
  await checkFacts(client)
  const stock = { type: 'npc', id: '340', direction: 'outgoing', relation: 'sells' }
  await checkCompact(client, { op: 'links', ...stock, limit: 20 })
  await checkCompact(client, {
    op: 'links',
    type: 'item',
    id: '2589',
    direction: 'incoming',
    limit: 20
  })
  await checkCompact(client, { op: 'sources', id: '2589', limit: 20 })
  await checkCompact(client, { op: 'sources', id: '40402', method: 'all' })
  await checkCompact(client, { op: 'sources', id: '728', method: 'vendor' })
  await checkList(client, 'links', stock, 'links')
  await checkList(client, 'lessons', { id: '5513' }, 'spells')
  await checkShopping(client)
  await Promise.all(['118', '728', '0'].map((id) => checkOverview(client, id)))
  await Promise.all(
    [{ limit: 1 }, { cursor: 'invalid' }].map(async (page) => {
      const args = { id: '728', method: 'overview', ...page }
      await checkInvalid(client, 'sources', args)
    })
  )
}

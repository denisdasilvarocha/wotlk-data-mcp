import { detailed, lookup, read } from '../catalog-client.mjs'
import { sequential, withSession } from './session.mjs'
import { cases, request, tasks } from './workload.mjs'
import assert from 'node:assert/strict'

const [, , baseline] = process.argv
assert(baseline, 'Supply the previous dist/index.mjs as the first argument')
const catalog = process.env.WOTLK_DATA_DB ?? 'dist/catalog.sqlite'

const examples = [
  ...cases,
  ['spell raw', 'record', { type: 'spell', id: '133', view: 'full' }],
  ['item overview', 'sources', { id: '728', method: 'overview' }],
  [
    'recipe reagents',
    'links',
    { type: 'spell', id: '2330', direction: 'outgoing', relation: 'reagent', limit: 1 }
  ],
  ['source revisions', 'coverage', { includeSources: true, limit: 10 }],
  [
    'ranked spell',
    'search',
    { types: ['spell'], query: 'Fireball', match: 'exact', filters: { spellRank: 1 } }
  ],
  [
    'item filters',
    'search',
    { types: ['item'], filters: { quality: 4, armorSubclass: 4 }, limit: 20 }
  ]
]

const views = [
  ['location', 'record', { type: 'npc', id: '340', view: 'full' }],
  ['rewards', 'record', { type: 'quest', id: '38', view: 'facts' }],
  ['missing', 'record', { type: 'item', id: '0' }],
  ['stock', 'links', { type: 'npc', id: '340', view: 'list', limit: 2 }],
  ['relations', 'links', { type: 'item', id: '728', view: 'summary' }],
  ['lesson list', 'lessons', { id: '5513', view: 'list', limit: 2 }],
  ['shopping', 'materials', { id: '2841', quantity: 15, view: 'shopping' }],
  ['all sources', 'sources', { id: '728', method: 'all', limit: 1 }],
  ['craft', 'sources', { id: '118', method: 'craft' }],
  ['boss loot', 'sources', { id: '50730', method: 'loot' }],
  ['full coverage', 'coverage', { coverage: 'full' }]
]

async function compare(before, after) {
  let matches = 0

  async function check(label, input, error = false) {
    const expected = await before.client.callTool(input)
    assert.equal(Boolean(expected.isError), error, label)
    assert.deepEqual(await after.client.callTool(input), expected, label)
    assert.deepEqual(await after.client.callTool(input), expected, `${label} repeated`)
    matches += 2
    return expected.structuredContent?.results[0]
  }

  async function page(entry, brief = false, remaining = 3) {
    const [label, op, args] = entry
    let current
    if (before.modern) {
      const input = brief ? request(true, entry) : lookup([detailed(op, args)])
      current = await check(label, input)
    } else {
      const legacy = await before.client.callTool(request(false, entry))
      assert(!legacy.isError, label)
      current = await read(after.client, op, args)
      assert.deepEqual(current, legacy.structuredContent, label)
      matches++
    }
    if (current.nextCursor && remaining > 1) {
      await page([label, op, { ...args, cursor: current.nextCursor }], brief, remaining - 1)
    }
  }

  if (before.modern) {
    const [previous] = before.tools
    const [current] = after.tools
    if (previous.description !== current.description) {
      assert.match(current.description, /compact for links\/sources/)
      console.log('Tool description changed. Checking schemas and annotations.')
    }
    assert.deepEqual(
      after.tools,
      before.tools.map((tool) => ({ ...tool, description: current.description }))
    )
    assert.equal(after.client.getInstructions(), before.client.getInstructions())
    await sequential(examples, (entry) => page(entry, true))
    await sequential(views, (entry) => page(entry))
    await sequential(Object.entries(tasks(true)), ([label, inputs]) =>
      sequential(inputs, (input) => check(label, input))
    )
    await check('invalid batch', lookup([{ op: 'coverage' }, { op: 'record', type: 'item' }]), true)
    await check('invalid cursor', lookup([{ op: 'search', query: 'Fireball', cursor: '!' }]), true)
  }
  await sequential(examples, (entry) => page(entry))
  console.log(`Matched ${matches} responses, including cursors.`)
}

await withSession(baseline, catalog, (before) =>
  withSession('dist/index.mjs', catalog, (after) => compare(before, after))
)

import { read } from '../catalog-client.mjs'
import { cases, request } from './workload.mjs'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'

const [, , baseline] = process.argv
assert(baseline, 'Supply the previous dist/index.mjs as the first argument')
const catalog = process.env.WOTLK_DATA_DB ?? 'dist/catalog.sqlite'

async function connect(cli) {
  const client = new Client(
    { name: 'catalog-compare', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  )
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, '--db', catalog]
    })
  )
  return client
}

const before = await connect(baseline)
const after = await connect('dist/index.mjs')
let pages = 0

async function compare([label, op, args], remaining = 3) {
  const legacy = await before.callTool(request(false, [label, op, args]))
  assert(!legacy.isError, label)
  const current = await read(after, op, args)
  assert.deepEqual(current, legacy.structuredContent, label)
  pages++
  if (current.nextCursor && remaining > 1) {
    await compare([label, op, { ...args, cursor: current.nextCursor }], remaining - 1)
  }
}

try {
  const extra = [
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
  await [...cases, ...extra].reduce(
    (done, entry) => done.then(() => compare(entry)),
    Promise.resolve()
  )
  console.log(`Matched ${pages} detailed responses, including cursors.`)
} finally {
  await Promise.all([before.close(), after.close()])
}

import { lookup } from '../catalog-client.mjs'
import { call, concurrency, sequential, stats, throughput, withSession } from './session.mjs'
import { cases, distinct, request, tasks } from './workload.mjs'
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    cli: { type: 'string', default: 'dist/index.mjs' },
    db: { type: 'string', default: process.env.WOTLK_DATA_DB ?? 'dist/catalog.sqlite' }
  }
})

const names = [
  "A'dal's Gift",
  "A'dal's Signet of Defense",
  "B'naar Console Transcription",
  "Ar'tor's Lockbox",
  'Azurite Ring',
  'A Treatise on Military Ranks',
  "Abjurer's Cloak"
]

async function exactSearches({ client, modern }) {
  const msByName = {}
  await sequential(['Shadowmourne', 'Copper Bar', "Acolyte's Robe", ...names], async (query) => {
    const input = request(modern, [query, 'search', { types: ['item'], query, match: 'exact' }])
    const { ms, text } = await call(client, input)
    const result = JSON.parse(text)
    const { records } = modern ? result.results[0] : result
    assert(
      records.some((record) => record.name === query),
      query
    )
    if (names.includes(query)) {
      msByName[query] = Number(ms.toFixed(3))
    }
  })
  return msByName
}

async function fiveItems(client) {
  const [batch] = tasks(true).fiveItems
  const singles = batch.arguments.requests.map((item) => lookup([item]))
  const separate = []
  const batched = []
  async function measure(inputs, times) {
    const start = performance.now()
    await sequential(inputs, (input) => call(client, input))
    times.push(performance.now() - start)
  }

  await sequential([...singles, batch], (input) => call(client, input))
  await sequential(Array.from({ length: 100 }), async (_, i) => {
    if (i % 2) {
      await measure(singles, separate)
    }
    await measure([batch], batched)
    if (!(i % 2)) {
      await measure(singles, separate)
    }
  })
  return { separate: stats(separate), batched: stats(batched) }
}

async function sustained({ client, modern }) {
  const inputs = cases.map((entry) => request(modern, entry))
  function repeated(rounds) {
    return Array.from({ length: rounds }, () => inputs).flat()
  }

  const warmup = 200
  const total = warmup + 2400
  const fresh = distinct(values.db, total / 2).map((entry) => request(modern, entry))
  assert.equal(new Set(fresh.map((input) => JSON.stringify(input))).size, total)
  await sequential(repeated(101), (input) => call(client, input))
  await throughput(client, repeated(10))
  await sequential(fresh.slice(0, warmup), (input) => call(client, input))
  const queries = fresh.slice(warmup)
  const cached = repeated(350)
  return {
    distinctCalls: queries.length,
    distinctCallsPerSecond: await throughput(client, queries),
    repeatedCalls: cached.length,
    callsPerSecond: await throughput(client, cached),
    ...(modern && { fiveItemsMs: await fiveItems(client) })
  }
}

const report = {
  node: process.version,
  concurrency,
  exactMs: await withSession(values.cli, values.db, exactSearches),
  ...(await withSession(values.cli, values.db, sustained))
}
console.log(JSON.stringify(report, null, 2))

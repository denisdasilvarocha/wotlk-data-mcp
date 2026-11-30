import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { cpus, loadavg, release } from 'node:os'
import { resolve } from 'node:path'

const paths = process.argv.slice(2)
assert.equal(paths.length, 3, 'Usage: node scripts/benchmark-name-search.mjs BASELINE UPDATED DB')
const [baselinePath, updatedPath, database] = paths.map((path) => resolve(path))
const rounds = 7
const query = 'Copper Bar'
const limit = 5
const copperBar = { type: 'item', id: '2840', name: query }

async function connect(path, client) {
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [path, '--db', database] })
  )
}

async function search(client, args) {
  const start = performance.now()
  const result = await client.callTool({ name: 'search', arguments: args })
  const ms = performance.now() - start
  if (result.isError) {
    assert.fail(JSON.stringify(result.content))
  }
  const { structuredContent: page } = result
  assert(Array.isArray(page?.records))
  const [content] = result.content
  assert.equal(content?.type, 'text')
  assert.deepEqual(JSON.parse(content.text), page)
  return { page, ms, bytes: Buffer.byteLength(JSON.stringify(result)) }
}

async function verifyExactSearch(client) {
  const { page: miss } = await search(client, { query: 'Copper', match: 'exact', types: ['item'] })
  assert.deepEqual(miss.records, [])
  assert.equal(miss.nextCursor, undefined)

  const duplicate = { query: 'Fireball', types: ['spell'], match: 'exact', limit }
  const { page: first } = await search(client, duplicate)
  assert.equal(typeof first.nextCursor, 'string')
  const { page: second } = await search(client, { ...duplicate, cursor: first.nextCursor })
  const spells = [...first.records, ...second.records]
  assert.equal(spells.length, 2 * limit)
  assert.equal(new Set(spells.map(({ id }) => id)).size, spells.length)
  assert(spells.every(({ name, type }) => name === duplicate.query && type === 'spell'))
}

function inOrder(items, operation) {
  return items.reduce((previous, item) => previous.then(() => operation(item)), Promise.resolve())
}

function report({ args, page, samples }) {
  const sorted = samples.map(({ ms }) => ms).toSorted((left, right) => left - right)
  return {
    args,
    records: page.records.map(({ type, id }) => ({ type, id })),
    hasMore: !!page.nextCursor,
    medianMs: sorted[Math.floor(rounds / 2)],
    rangeMs: [sorted[0], sorted.at(-1)],
    samples
  }
}

const baseline = new Client({ name: 'wotlk-name-benchmark', version: '1.0.0' })
const updated = new Client({ name: 'wotlk-name-benchmark', version: '1.0.0' })
const comparisons = [
  { label: 'typed', args: { query, limit, types: ['item'] }, expectedCount: 1 },
  { label: 'untyped', args: { query, limit }, expectedCount: limit }
].map(({ label, args, expectedCount }) => ({
  expectedCount,
  workloads: [
    { mode: 'Baseline', client: baseline, options: {} },
    { mode: 'BaselineFull', client: baseline, options: { coverage: 'full' } },
    { mode: 'Updated', client: updated, options: {} },
    { mode: 'UpdatedFull', client: updated, options: { coverage: 'full' } },
    { mode: 'Exact', client: updated, options: { match: 'exact' } },
    { mode: 'ExactFull', client: updated, options: { match: 'exact', coverage: 'full' } }
  ].map(({ mode, client, options }) => ({
    name: `${label}${mode}`,
    client,
    args: { ...args, ...options },
    samples: []
  }))
}))
const workloads = comparisons.flatMap((comparison) => comparison.workloads)

try {
  await connect(baselinePath, baseline)
  await connect(updatedPath, updated)

  await inOrder(workloads, async (workload) => {
    const { page } = await search(workload.client, workload.args)
    const [record] = page.records
    const { type, id, name } = record ?? {}
    assert.deepEqual({ type, id, name }, copperBar, workload.name)
    workload.page = page
  })

  for (const comparison of comparisons) {
    const [legacy, legacyFull, current, full, exact, exactFull] = comparison.workloads.map(
      ({ page }) => page
    )
    assert.equal(legacy.records.length, comparison.expectedCount)
    assert.deepEqual(current.records, legacy.records)
    assert.equal(current.nextCursor, legacy.nextCursor)
    assert.deepEqual(full, legacyFull)
    assert.deepEqual(exact.records, legacy.records.slice(0, 1))
    assert.deepEqual(exactFull.records, exact.records)
    assert.deepEqual(exactFull.coverage, legacyFull.coverage)
    assert.equal(exact.nextCursor, undefined)
    assert.equal(exactFull.nextCursor, undefined)
  }

  const loadBefore = loadavg()
  const orders = Array.from({ length: rounds }, (_, round) =>
    round % 2 === 0 ? workloads : workloads.toReversed()
  )
  await inOrder(orders.flat(), async ({ name, client, args, page: expected, samples }) => {
    const { page, ms, bytes } = await search(client, args)
    assert.deepEqual(page, expected, name)
    samples.push({ ms, bytes })
  })
  const loadAfter = loadavg()
  await verifyExactSearch(updated)

  const processors = cpus()
  console.log(
    JSON.stringify(
      {
        node: process.version,
        os: release(),
        cpu: processors[0]?.model ?? null,
        logicalCpus: processors.length,
        loadBefore,
        loadAfter,
        baselinePath,
        updatedPath,
        database,
        databaseBytes: statSync(database).size,
        rounds,
        warmupRounds: 1,
        failures: 0,
        results: Object.fromEntries(workloads.map((workload) => [workload.name, report(workload)]))
      },
      null,
      2
    )
  )
} finally {
  await Promise.all([baseline.close(), updated.close()])
}

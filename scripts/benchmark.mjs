import {
  assertFilteredSearch,
  assertItemLookup,
  assertSourceInventory,
  callTool,
  connectCatalog,
  filteredSearch,
  itemLookup
} from './verify-catalog.mjs'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { arch, cpus, loadavg, release, totalmem, type } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'

const trials = 7
const warmup = 20
const samples = 50
const budgets = {
  coldP95Ms: 150,
  lookupP95Ms: 2,
  filteredSearchP95Ms: 16,
  lookupMaxBytes: 8_192,
  filteredSearchMaxBytes: 12_288
}
const workloads = {
  lookup: { tool: 'get_record', args: itemLookup, check: assertItemLookup },
  filteredSearch: { tool: 'search', args: filteredSearch, check: assertFilteredSearch }
}

async function measure(client, workload, start = performance.now()) {
  const response = await callTool(client, workload.tool, workload.args)
  const ms = performance.now() - start
  workload.check(response.structuredContent)
  return { ms, bytes: Buffer.byteLength(JSON.stringify(response)) }
}

function stats(data) {
  const sorted = data.toSorted((left, right) => left - right)
  function percentile(fraction) {
    return sorted[Math.ceil(fraction * sorted.length) - 1]
  }
  return {
    n: sorted.length,
    min: sorted[0],
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1)
  }
}

function repeat(count, operation) {
  return Array.from({ length: count }).reduce(async (previous, _, index) => {
    await previous
    await operation(index)
  }, Promise.resolve())
}

function inventory(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assertSourceInventory(db.prepare('SELECT * FROM sources').all())
    return {
      bytes: statSync(path).size,
      records: db
        .prepare('SELECT type, COUNT(*) AS rows FROM records GROUP BY type ORDER BY type')
        .all(),
      links: db.prepare('SELECT COUNT(*) AS rows FROM links').get().rows,
      sources: db
        .prepare(`
        SELECT revision, build, status, COUNT(*) AS inputs, SUM(rows) AS rows
        FROM sources GROUP BY revision, build, status ORDER BY revision, status
      `)
        .all()
    }
  } finally {
    db.close()
  }
}

const { positionals, values } = parseArgs({
  options: { check: { type: 'boolean' } },
  allowPositionals: true
})
assert(positionals.length <= 1, 'Usage: node scripts/benchmark.mjs [--check] [CLI]')
const [cli] = positionals
const { WOTLK_DATA_DB: database } = process.env
assert(database, 'Set WOTLK_DATA_DB to a locally imported catalog')
const machine = {
  os: type(),
  release: release(),
  arch: arch(),
  cpu: cpus()[0].model,
  logicalCpus: cpus().length,
  memoryBytes: totalmem(),
  node: process.version,
  loadAverage: loadavg()
}
const cold = []
const lookup = []
const filtered = []

await repeat(trials, async () => {
  const { client, connect } = connectCatalog(cli)
  try {
    const start = performance.now()
    await connect()
    await client.listTools()
    cold.push(await measure(client, workloads.lookup, start))
    await repeat(warmup + samples, async (index) => {
      const lookupSample = await measure(client, workloads.lookup)
      const filteredSample = await measure(client, workloads.filteredSearch)
      if (index >= warmup) {
        lookup.push(lookupSample)
        filtered.push(filteredSample)
      }
    })
  } finally {
    await client.close()
  }
})

const measurements = {
  coldMs: stats(cold.map(({ ms }) => ms)),
  lookupMs: stats(lookup.map(({ ms }) => ms)),
  filteredSearchMs: stats(filtered.map(({ ms }) => ms)),
  lookupBytes: stats(lookup.map(({ bytes }) => bytes)),
  filteredSearchBytes: stats(filtered.map(({ bytes }) => bytes))
}
console.log(JSON.stringify({ machine, dataset: inventory(database), measurements }, null, 2))
if (values.check) {
  const measured = {
    coldP95Ms: measurements.coldMs.p95,
    lookupP95Ms: measurements.lookupMs.p95,
    filteredSearchP95Ms: measurements.filteredSearchMs.p95,
    lookupMaxBytes: measurements.lookupBytes.max,
    filteredSearchMaxBytes: measurements.filteredSearchBytes.max
  }
  const failures = Object.entries(measured).filter(([metric, value]) => value > budgets[metric])
  assert.deepEqual(failures, [], `Budget exceeded: ${JSON.stringify({ failures, budgets })}`)
}

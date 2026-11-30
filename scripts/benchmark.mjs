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
  compactLookupP95Ms: 2,
  untypedContainsP95Ms: 150,
  clothLootP95Ms: 35,
  compactLookupMaxBytes: 1_024,
  lookupMaxBytes: 8_192,
  filteredSearchMaxBytes: 12_288
}
const workloads = {
  lookup: {
    tool: 'get_record',
    args: { ...itemLookup, view: 'full' },
    check(result) {
      assertItemLookup(result)
      assert(result.record.detail)
    }
  },
  filteredSearch: { tool: 'search', args: filteredSearch, check: assertFilteredSearch },
  compactLookup: {
    tool: 'get_record',
    args: { type: itemLookup.type, id: itemLookup.id },
    check(result) {
      assertItemLookup(result)
      assert(result.record.locator)
      assert(!Object.hasOwn(result.record, 'detail'))
    }
  },
  untypedContains: {
    tool: 'search',
    args: { query: 'Shadowmourne', match: 'contains' },
    check({ records, nextCursor }) {
      assert(
        records.some((r) => r.type === 'item' && r.id === '49623' && r.name === 'Shadowmourne')
      )
      assert(
        records.some((r) => r.type === 'spell' && r.name.toLowerCase().indexOf('shadowmourne') > 0)
      )
      assert(nextCursor)
    }
  },
  clothLoot: {
    tool: 'get_item_sources',
    args: { id: '33470', limit: 5 },
    check({ item, sources, nextCursor }) {
      assert.equal(item.id, '33470')
      assert.equal(item.name, 'Frostweave Cloth')
      assert.deepEqual(
        sources.map(({ owner }) => owner.id),
        ['27232', '28027', '28138', '28189', '29974']
      )
      for (const { owner, path } of sources) {
        assert.equal(owner.type, 'npc')
        assert.deepEqual(
          path.map(({ id }) => id),
          [`creature_loot_template:${owner.id}:33470`]
        )
      }
      assert(nextCursor)
    }
  }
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
const processors = cpus()
const machine = {
  os: type(),
  release: release(),
  arch: arch(),
  cpu: processors[0]?.model ?? null,
  logicalCpus: processors.length,
  memoryBytes: totalmem(),
  node: process.version,
  loadAverage: loadavg()
}
const cold = []
const runs = Object.fromEntries(Object.keys(workloads).map((name) => [name, []]))
const scheduled = Object.entries(workloads)

await repeat(trials, async () => {
  const { client, connect } = connectCatalog(cli, 'legacy')
  try {
    const start = performance.now()
    await connect()
    await client.listTools()
    cold.push(await measure(client, workloads.lookup, start))
    await repeat((warmup + samples) * scheduled.length, async (index) => {
      const [name, workload] = scheduled[index % scheduled.length]
      const sample = await measure(client, workload)
      if (index >= warmup * scheduled.length) {
        runs[name].push(sample)
      }
    })
  } finally {
    await client.close()
  }
})

const measurements = { coldMs: stats(cold.map(({ ms }) => ms)) }
for (const [name, entries] of Object.entries(runs)) {
  measurements[`${name}Ms`] = stats(entries.map(({ ms }) => ms))
  measurements[`${name}Bytes`] = stats(entries.map(({ bytes }) => bytes))
}
console.log(JSON.stringify({ machine, dataset: inventory(database), measurements }, null, 2))
if (values.check) {
  const measured = {
    coldP95Ms: measurements.coldMs.p95,
    lookupP95Ms: measurements.lookupMs.p95,
    filteredSearchP95Ms: measurements.filteredSearchMs.p95,
    compactLookupP95Ms: measurements.compactLookupMs.p95,
    untypedContainsP95Ms: measurements.untypedContainsMs.p95,
    clothLootP95Ms: measurements.clothLootMs.p95,
    compactLookupMaxBytes: measurements.compactLookupBytes.max,
    lookupMaxBytes: measurements.lookupBytes.max,
    filteredSearchMaxBytes: measurements.filteredSearchBytes.max
  }
  const failures = Object.entries(measured).filter(([metric, value]) => value > budgets[metric])
  assert.deepEqual(failures, [], `Budget exceeded: ${JSON.stringify({ failures, budgets })}`)
}

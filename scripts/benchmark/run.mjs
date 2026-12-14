import { cases, distinct, request, tasks } from './workload.mjs'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    cli: { type: 'string', default: 'dist/index.mjs' },
    db: { type: 'string', default: process.env.WOTLK_DATA_DB ?? 'dist/catalog.sqlite' },
    rounds: { type: 'string', default: '50' }
  }
})
const rounds = Number(values.rounds)
assert(Number.isSafeInteger(rounds) && rounds > 0)
const concurrency = 8
const texts = {}
const report = { node: process.version, rounds, concurrency, latencyMs: {}, tasks: {} }

function stats(times) {
  times.sort((a, b) => a - b)
  function percentile(q) {
    return Number(times[Math.ceil(times.length * q) - 1].toFixed(3))
  }
  return { p50: percentile(0.5), p95: percentile(0.95) }
}

function rss(pid) {
  return Math.round(
    Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024
  )
}

async function connect() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [values.cli, '--db', values.db]
  })
  const client = new Client(
    { name: 'catalog-benchmark', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  )
  const before = performance.now()
  await client.connect(transport)
  const { tools } = await client.listTools()
  const startup = performance.now() - before
  const modern = tools.some((t) => t.name === 'lookup')
  texts.definitions = JSON.stringify(tools)
  texts.instructions = client.getInstructions()
  return { client, modern, startup, pid: transport.pid }
}

async function call(client, input) {
  const start = performance.now()
  const result = await client.callTool(input)
  const ms = performance.now() - start
  if (result.isError) {
    assert.fail(JSON.stringify(result.content))
  }
  return { ms, text: result.content[0].text }
}

function sequential(items, run) {
  return items.reduce((done, item, i) => done.then(() => run(item, i)), Promise.resolve())
}

async function timedRound(client, inputs, times) {
  await sequential(inputs, async (input, i) => {
    const { ms, text } = await call(client, input)
    times[i].push(ms)
    texts[cases[i][0]] = text
  })
}

function metrics(times) {
  return Object.fromEntries(cases.map(([label], i) => [label, stats(times[i])]))
}

async function throughput(client, inputs) {
  const started = performance.now()
  const groups = []
  for (let i = 0; i < inputs.length; i += concurrency) {
    groups.push(inputs.slice(i, i + concurrency))
  }
  await sequential(groups, (group) => Promise.all(group.map((input) => call(client, input))))
  return Math.round((inputs.length * 1000) / (performance.now() - started))
}

async function profile({ client, pid, modern }, inputs) {
  const times = cases.map(() => [])
  await sequential(Array.from({ length: rounds }), () => timedRound(client, inputs, times))
  report.latencyMs = metrics(times)
  report.callsPerSecond = await throughput(client, Array.from({ length: 10 }, () => inputs).flat())
  const fresh = {}
  const entries = distinct(values.db, rounds * 2)
  await sequential(entries.slice(0, rounds * 2), async (entry) => {
    const { ms } = await call(client, request(modern, entry))
    const samples = (fresh[entry[0]] ??= [])
    samples.push(ms)
  })
  for (const [label, samples] of Object.entries(fresh)) {
    report.latencyMs[label] = stats(samples)
  }
  report.distinctCallsPerSecond = await throughput(
    client,
    entries.slice(rounds * 2).map((entry) => request(modern, entry))
  )
  report.endRSSMiB = rss(pid)
  await sequential(Object.entries(tasks(modern)), async ([label, queries]) => {
    report.tasks[label] = queries.length
    await sequential(queries, async (input, i) => {
      texts[label + i] = (await call(client, input)).text
    })
  })
}

const starts = []
const first = cases.map(() => [])
await sequential(Array.from({ length: 10 }), async (_, n) => {
  const session = await connect()
  try {
    starts.push(session.startup)
    const inputs = cases.map((entry) => request(session.modern, entry))
    if (!n) {
      report.startupRSSMiB = rss(session.pid)
    }
    await timedRound(session.client, inputs, first)
    if (!n) {
      await profile(session, inputs)
    }
  } finally {
    await session.client.close()
  }
})
report.firstPassMs = metrics(first)
report.startupMs = stats(starts)
const tokenizer =
  'import json,sys,tiktoken; enc=tiktoken.get_encoding("o200k_base"); print(json.dumps({k:len(enc.encode_ordinary(s)) for k,s in json.load(sys.stdin).items()}))'
report.tokens = JSON.parse(
  execFileSync('uv', ['run', '--with', 'tiktoken==0.14.0', 'python', '-c', tokenizer], {
    input: JSON.stringify(texts),
    encoding: 'utf8'
  })
)
console.log(JSON.stringify(report, null, 2))

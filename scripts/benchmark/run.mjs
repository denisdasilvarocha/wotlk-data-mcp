import { sequential, withSession } from './session.mjs'
import { cases, distinct, request, tasks } from './workload.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

async function call(client, input) {
  const start = performance.now()
  const result = await client.callTool(input)
  const ms = performance.now() - start
  if (result.isError) {
    assert.fail(JSON.stringify(result.content))
  }
  return { ms, text: result.content[0].text }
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
  report.repeatedMixMs = stats(times.flat())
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
async function measure(session) {
  const initial = starts.length === 0
  starts.push(session.startup)
  const inputs = cases.map((entry) => request(session.modern, entry))
  if (initial) {
    texts.definitions = JSON.stringify(session.tools)
    texts.instructions = session.client.getInstructions()
    report.startupRSSMiB = rss(session.pid)
  }
  await timedRound(session.client, inputs, first)
  if (initial) {
    await profile(session, inputs)
  }
}

const directory = mkdtempSync(join(tmpdir(), 'catalog-benchmark-'))
const peakFile = join(directory, 'peak-rss')
try {
  await withSession(values.cli, values.db, measure, peakFile)
  report.peakRSSMiB = Math.round(Number(readFileSync(peakFile, 'utf8')) / 1024)
} finally {
  rmSync(directory, { recursive: true, force: true })
}
await sequential(Array.from({ length: 9 }), () => withSession(values.cli, values.db, measure))
report.firstPassMixMs = stats(first.flat())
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

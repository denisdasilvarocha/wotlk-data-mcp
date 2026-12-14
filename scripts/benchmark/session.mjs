import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'

export const concurrency = 8

export async function withSession(cli, db, run, peakFile) {
  const preload = peakFile ? ['--import', new URL('./peak-rss.mjs', import.meta.url).href] : []
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...preload, cli, '--db', db],
    env: peakFile ? { WOTLK_BENCHMARK_RSS: peakFile } : {}
  })
  const client = new Client(
    { name: 'catalog-benchmark', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  )
  const before = performance.now()
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    return await run({
      startup: performance.now() - before,
      modern: tools.some((tool) => tool.name === 'lookup'),
      pid: transport.pid,
      tools,
      client
    })
  } finally {
    await client.close()
  }
}

export function sequential(items, run) {
  return items.reduce((done, item, i) => done.then(() => run(item, i)), Promise.resolve())
}

export function stats(times) {
  times.sort((a, b) => a - b)
  function percentile(q) {
    return Number(times[Math.ceil(times.length * q) - 1].toFixed(3))
  }
  return { p50: percentile(0.5), p95: percentile(0.95) }
}

export async function call(client, input) {
  const start = performance.now()
  const result = await client.callTool(input)
  const ms = performance.now() - start
  if (result.isError) {
    assert.fail(JSON.stringify(result.content))
  }
  return { ms, text: result.content[0].text }
}

export async function throughput(client, inputs) {
  const started = performance.now()
  const groups = []
  for (let i = 0; i < inputs.length; i += concurrency) {
    groups.push(inputs.slice(i, i + concurrency))
  }
  await sequential(groups, (group) => Promise.all(group.map((input) => call(client, input))))
  return Math.round((inputs.length * 1000) / (performance.now() - started))
}

import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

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

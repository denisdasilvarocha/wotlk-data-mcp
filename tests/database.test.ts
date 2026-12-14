import { getDatabase } from '../src/database.ts'
import { temporaryDirectory } from './fixtures/directory.ts'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  readFileSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'

import type { ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'

let directory: string
const catalog = Buffer.from('small catalog fixture')
const snapshot = {
  bytes: catalog.length,
  sha256: createHash('sha256').update(catalog).digest('hex')
}
const tag = `database-${snapshot.sha256}`
const repository = 'denisdasilvarocha/wotlk-data-mcp'
const releases = `https://api.github.com/repos/${repository}/releases`

beforeEach(() => {
  const temp = temporaryDirectory()
  directory = temp.path
  vi.stubEnv('WOTLK_DATA_GITHUB_TOKEN', undefined)
  return (): void => temp.remove()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function compressed(body: Buffer): Response {
  return new Response(Uint8Array.from(zstdCompressSync(body)))
}

async function withDownloader(
  run: (
    child: ChildProcessByStdio<Writable, Readable, null>,
    closed: Promise<number | null>
  ) => Promise<void>
): Promise<void> {
  const script = fileURLToPath(new URL('./fixtures/downloader.ts', import.meta.url))
  const child = spawn(
    process.execPath,
    [script, directory, JSON.stringify(snapshot), zstdCompressSync(catalog).toString('base64')],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve)
    child.once('error', reject)
  })
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      closed.then((code) => {
        throw new Error(`Downloader exited (${code}) before starting the fixture download.`)
      })
    ])
    await run(child, closed)
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
    await closed
  }
}

test('rejects a corrupt database and can download and reuse the correct asset offline', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(compressed(Buffer.alloc(catalog.length)))
    .mockResolvedValueOnce(compressed(catalog))
  vi.stubGlobal('fetch', fetch)

  await expect(getDatabase(directory, snapshot)).rejects.toThrow('does not match')
  const database = await getDatabase(directory, snapshot)
  expect(fetch).toHaveBeenCalledWith(
    `https://github.com/${repository}/releases/download/${tag}/database`
  )
  expect(basename(database)).toBe('database')
  expect(readFileSync(database)).toEqual(catalog)
  vi.stubGlobal('fetch', () => {
    throw new Error('offline')
  })
  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
})

test('replaces a truncated cache entry with a verified download', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => compressed(catalog))
  vi.stubGlobal('fetch', fetch)
  const database = await getDatabase(directory, snapshot)
  truncateSync(database, 1)

  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
  expect(readFileSync(database)).toEqual(catalog)
})

test('repairs same-size corruption after the modification time is restored', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  fetch.mockResolvedValueOnce(compressed(catalog))
  const database = await getDatabase(directory, snapshot)
  const time = new Date('2020-01-01T00:00:00.000Z')
  utimesSync(database, time, time)

  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
  expect(fetch).toHaveBeenCalledTimes(1)
  const { ctimeNs } = statSync(database, { bigint: true })

  const corrupt = Buffer.alloc(catalog.length)
  writeFileSync(database, corrupt)
  await vi.waitFor(() => {
    utimesSync(database, time, time)
    expect(statSync(database, { bigint: true }).ctimeNs).not.toBe(ctimeNs)
  })
  fetch.mockResolvedValueOnce(compressed(corrupt)).mockResolvedValueOnce(compressed(catalog))
  await expect(getDatabase(directory, snapshot)).rejects.toThrow('does not match')
  expect(readFileSync(database)).toEqual(corrupt)
  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
  expect(readFileSync(database)).toEqual(catalog)
})

test('reuses the verified download produced by a concurrent process', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  await withDownloader(async (child, closed) => {
    const pending = getDatabase(directory, snapshot)
    child.stdin.end()
    const [database, code] = await Promise.all([pending, closed])
    expect(code).toBe(0)
    expect(readFileSync(database)).toEqual(catalog)
    expect(fetch).not.toHaveBeenCalled()
  })
})

test('cleans up an interrupted process download before retrying', async () => {
  const staging = join(directory, 'releases', snapshot.sha256, '.download')
  const partial = join(staging, 'database')
  await withDownloader(async (child, closed) => {
    await vi.waitFor(() => expect(existsSync(partial)).toBe(true), { interval: 5 })
    child.kill('SIGKILL')
    await closed

    vi.stubGlobal('fetch', async (): Promise<Response> => {
      expect(existsSync(partial)).toBe(false)
      return compressed(catalog)
    })
    const database = await getDatabase(directory, snapshot)
    expect(readFileSync(database)).toEqual(catalog)
    expect(existsSync(staging)).toBe(false)
  })
})

test('rejects invalid private asset IDs before attempting a download', async () => {
  vi.stubEnv('WOTLK_DATA_GITHUB_TOKEN', 'test-token')
  const release = Response.json({ assets: [{ name: 'database', id: 0 }] })
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(release)
  vi.stubGlobal('fetch', fetch)
  await expect(getDatabase(directory, snapshot)).rejects.toThrow(/id/)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('downloads the named asset through the authenticated release API', async () => {
  const token = 'test-token'
  vi.stubEnv('WOTLK_DATA_GITHUB_TOKEN', token)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({
        assets: [
          { name: 'another-asset', id: 1 },
          { name: 'database', id: 2 }
        ]
      })
    )
    .mockResolvedValueOnce(compressed(catalog))
  vi.stubGlobal('fetch', fetch)
  const database = await getDatabase(directory, snapshot)
  expect(fetch).toHaveBeenNthCalledWith(1, `${releases}/tags/${tag}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }
  })
  expect(fetch).toHaveBeenNthCalledWith(2, `${releases}/assets/2`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/octet-stream' }
  })
  expect(readFileSync(database)).toEqual(catalog)
})
